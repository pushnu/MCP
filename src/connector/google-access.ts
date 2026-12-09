import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { NotificationService } from "../notification/notification.service.js";
import { ConnectorRepository } from "./connector.repository.js";
import { GOOGLE_SCOPES, type GoogleFeature, type TokenEnvelope } from "./envelopes.js";
import { GoogleAuthApi, GoogleHttpError, GoogleInvalidGrantError } from "./google-auth.api.js";
import { GOOGLE_OAUTH_CLIENT, type GoogleOAuthClient } from "./google-oauth.config.js";

const GOOGLE = "google";
/** 만료 1분 전이면 미리 갱신한다. */
const REFRESH_MARGIN_SECONDS = 60;
const REFRESH_TIMEOUT_MS = 10_000;
export const CONNECTOR_EXPIRED_KEY = "CONNECTOR_EXPIRED|google";

/** 갱신 자체가 실패했을 때(네트워크·5xx) 기능별 오류 코드 */
const API_ERROR: Record<GoogleFeature, { code: string; message: string }> = {
  GMAIL_READ: { code: "GMAIL_API_ERROR", message: "Gmail에서 응답을 받지 못했습니다." },
  CALENDAR_READ: { code: "GOOGLE_CALENDAR_API_ERROR", message: "Google 캘린더에서 응답을 받지 못했습니다." },
};

const notConnected = (): ApiError => new ApiError(409, "GOOGLE_NOT_CONNECTED", "Google 계정을 먼저 연결해 주세요.");
const authExpired = (): ApiError =>
  new ApiError(409, "GOOGLE_AUTH_EXPIRED", "Google 연결이 만료되었습니다. 다시 연결해 주세요.");

/**
 * Google API 호출에 쓸 access token을 준다(F-05·F-06·G-02).
 * 연결·권한 확인, 만료 전 갱신, 401이면 한 번만 갱신 후 재시도, 동시 갱신은 한 번으로 묶는다.
 * 연결 번호(세대)는 해제·재연결 때 올라가며, 옛 세대의 갱신 결과는 저장하지 않는다(F-04).
 */
@Injectable()
export class GoogleAccess {
  private generation = 0;
  private controller = new AbortController();
  private refreshing: { generation: number; promise: Promise<string> } | null = null;

  constructor(
    @Inject(ConnectorRepository) private readonly repo: ConnectorRepository,
    @Inject(GOOGLE_OAUTH_CLIENT) private readonly client: GoogleOAuthClient | null,
    @Inject(GoogleAuthApi) private readonly api: GoogleAuthApi,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async withToken<T>(feature: GoogleFeature, call: (token: string, signal: AbortSignal) => Promise<T>): Promise<T> {
    const generation = this.generation;
    const signal = this.controller.signal;
    const stored = this.usableToken(feature);
    let access =
      stored.expiresAt - REFRESH_MARGIN_SECONDS > this.clock.now()
        ? stored.accessToken
        : await this.refresh(feature, generation, stored.accessToken);

    let result: T;
    try {
      result = await this.run(call, access, signal, generation);
    } catch (e) {
      if (!(e instanceof GoogleHttpError && e.status === 401)) throw e;
      access = await this.refresh(feature, generation, access);
      result = await this.run(call, access, signal, generation);
    }
    this.repo.touch(GOOGLE, this.clock.now());
    return result;
  }

  /** 진행 중인 Google 호출을 취소하고 세대를 올린다. 해제·재연결 때 부른다. */
  cutOff(): void {
    this.controller.abort();
    this.controller = new AbortController();
    this.generation += 1;
    this.refreshing = null;
  }

  private async run<T>(
    call: (token: string, signal: AbortSignal) => Promise<T>,
    access: string,
    signal: AbortSignal,
    generation: number,
  ): Promise<T> {
    try {
      const result = await call(access, signal);
      if (generation !== this.generation) throw notConnected();
      return result;
    } catch (e) {
      if (generation !== this.generation) throw notConnected();
      throw e;
    }
  }

  /** 연결 상태와 권한을 확인하고 저장된 토큰을 연다. */
  private usableToken(feature: GoogleFeature): TokenEnvelope {
    const row = this.repo.find(GOOGLE);
    if (!row || row.status === "NOT_CONNECTED") throw notConnected();
    if (row.status === "EXPIRED" || row.status === "ERROR") throw authExpired();
    const token = this.repo.token(GOOGLE);
    if (!token) throw notConnected();
    if (!row.grantedScopes.includes(GOOGLE_SCOPES[feature])) {
      throw new ApiError(409, "GOOGLE_SCOPE_NOT_GRANTED", "이 기능에 필요한 Google 권한이 없습니다.");
    }
    return token;
  }

  /** 갱신을 하나로 묶는다. 그사이 다른 요청이 이미 갱신했으면 그 토큰을 쓴다. */
  private refresh(feature: GoogleFeature, generation: number, staleAccess: string): Promise<string> {
    if (generation !== this.generation) return Promise.reject(notConnected());
    if (this.refreshing?.generation === generation) return this.refreshing.promise;
    const promise = this.doRefresh(feature, generation, staleAccess).finally(() => {
      if (this.refreshing?.promise === promise) this.refreshing = null;
    });
    this.refreshing = { generation, promise };
    return promise;
  }

  private async doRefresh(feature: GoogleFeature, generation: number, staleAccess: string): Promise<string> {
    const stored = this.repo.token(GOOGLE);
    if (!stored) throw notConnected();
    if (stored.accessToken !== staleAccess && stored.expiresAt - REFRESH_MARGIN_SECONDS > this.clock.now()) {
      return stored.accessToken;
    }
    if (!this.client) throw new ApiError(502, API_ERROR[feature].code, API_ERROR[feature].message);

    let renewed;
    try {
      renewed = await this.api.refresh(
        { refreshToken: stored.refreshToken, client: this.client },
        AbortSignal.any([this.controller.signal, AbortSignal.timeout(REFRESH_TIMEOUT_MS)]),
      );
    } catch (e) {
      if (generation !== this.generation) throw notConnected();
      if (e instanceof GoogleInvalidGrantError) {
        this.markExpired();
        throw authExpired();
      }
      throw new ApiError(502, API_ERROR[feature].code, API_ERROR[feature].message);
    }
    // 해제·재연결이 먼저 끝났으면 옛 토큰을 되살리지 않는다.
    if (generation !== this.generation) throw notConnected();
    const saved = this.db.tx(() =>
      this.repo.saveToken(GOOGLE, {
        accessToken: renewed.accessToken,
        refreshToken: renewed.refreshToken ?? stored.refreshToken,
        expiresAt: this.clock.now() + renewed.expiresIn,
      }),
    );
    if (!saved) throw notConnected();
    return renewed.accessToken;
  }

  /** refresh token이 무효다. EXPIRED로 바꾸고 다시 연결하라는 알림을 연다. */
  private markExpired(): void {
    this.db.tx(() => this.repo.setStatus(GOOGLE, "EXPIRED"));
    this.notifications.open({
      type: "CONNECTOR_EXPIRED",
      dedupeKey: CONNECTOR_EXPIRED_KEY,
      payload: {
        title: "Google 연결이 만료되었습니다",
        message: "메일 검색과 Google 일정 가져오기를 쓰려면 Google 계정을 다시 연결해 주세요.",
        target: { type: "CONNECTOR", id: GOOGLE, analysisId: null },
        dueAt: null,
      },
    });
  }
}
