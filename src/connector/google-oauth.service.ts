import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { AddressInfo } from "node:net";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { KeyStore } from "../core/key-store.js";
import { NotificationService } from "../notification/notification.service.js";
import { ConnectorRepository, type ConnectorStatus } from "./connector.repository.js";
import type { GoogleCallbackQuery } from "./dto/google-callback.query.js";
import { GOOGLE_SCOPES, type GoogleFeature } from "./envelopes.js";
import { CONNECTOR_EXPIRED_KEY, GoogleAccess } from "./google-access.js";
import { GoogleAuthApi, type GoogleTokenResponse } from "./google-auth.api.js";
import { GOOGLE_OAUTH_CLIENT, type GoogleOAuthClient } from "./google-oauth.config.js";
import { OAUTH_STATE_TTL_SECONDS, OAuthStateStore } from "./oauth-state.store.js";
import type { ConnectResponse, DisconnectResponse } from "./responses.js";

const GOOGLE = "google";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
/** 계정 이메일을 id_token으로 받기 위한 권한. requestedScopes에는 넣지 않는다. */
const IDENTITY_SCOPES = ["openid", "email"];
const FEATURE_SCOPES: string[] = Object.values(GOOGLE_SCOPES);
const EXCHANGE_TIMEOUT_MS = 10_000;
const REVOKE_TIMEOUT_MS = 5_000;
export const CALLBACK_PATH = "/api/connectors/google/callback";

/** Google OAuth(PKCE) 흐름. F-01 시작, F-02 콜백, F-04 해제 */
@Injectable()
export class GoogleOAuthService implements OnModuleInit {
  constructor(
    @Inject(GOOGLE_OAUTH_CLIENT) private readonly client: GoogleOAuthClient | null,
    @Inject(ConnectorRepository) private readonly repo: ConnectorRepository,
    @Inject(OAuthStateStore) private readonly states: OAuthStateStore,
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
    @Inject(GoogleAuthApi) private readonly api: GoogleAuthApi,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(GoogleAccess) private readonly access: GoogleAccess,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  /** 앱 시작 때 CONNECTING이 남아 있으면 토큰이 있으면 CONNECTED, 없으면 NOT_CONNECTED로 되돌린다. */
  onModuleInit(): void {
    this.repo.revertConnecting(GOOGLE, this.repo.hasToken(GOOGLE) ? "CONNECTED" : "NOT_CONNECTED");
  }

  /** 10분 안에 끝나지 않은 로그인 대기를 정리하고 이전 상태로 되돌린다. */
  expireStale(): void {
    const previous = this.states.takeExpired();
    if (previous !== null) this.repo.revertConnecting(GOOGLE, previous);
  }

  /**
   * F-01 연결 시작. 이미 CONNECTED이고 요청한 권한이 모두 있으면 409. 빠진 권한을 더하는 요청은 허용한다.
   * state·code_verifier는 메모리에만 둔다.
   */
  start(features: GoogleFeature[]): ConnectResponse {
    this.expireStale();
    const current = this.repo.find(GOOGLE);
    if (!current) throw new Error("connector row is missing");
    const requestedScopes = features.map((f) => GOOGLE_SCOPES[f]);
    if (current.status === "CONNECTED" && requestedScopes.every((s) => current.grantedScopes.includes(s))) {
      throw new ApiError(409, "ALREADY_CONNECTED", "이미 Google 계정이 연결되어 있습니다.");
    }
    if (!this.client) {
      throw new ApiError(409, "GOOGLE_CLIENT_NOT_CONFIGURED", "Google 연결 설정이 아직 없습니다.");
    }
    const previous: ConnectorStatus =
      current.status === "CONNECTING" ? (this.states.previousStatus() ?? this.fallbackStatus()) : current.status;
    const redirectUri = this.redirectUri();
    const { state, codeChallenge } = this.states.issue(features, previous, redirectUri);
    this.repo.setStatus(GOOGLE, "CONNECTING");

    const params = new URLSearchParams({
      client_id: this.client.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: [...IDENTITY_SCOPES, ...requestedScopes].join(" "),
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state,
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
    });
    return {
      connectorId: GOOGLE,
      status: "CONNECTING",
      authUrl: `${AUTH_ENDPOINT}?${params.toString()}`,
      state,
      requestedScopes,
      expiresIn: OAUTH_STATE_TTL_SECONDS,
    };
  }

  /**
   * F-02 콜백. state는 꺼내는 순간 지운다. 실패하면 연결 대기 전 상태로 되돌린다.
   * 잠금 중이면 토큰 교환을 하지 않고, 교환하는 동안 잠기면 받은 토큰의 폐기를 시도한 뒤 423.
   */
  async finish(q: GoogleCallbackQuery): Promise<void> {
    const pending = this.states.consume(q.state);
    if (!pending) {
      this.expireStale();
      throw new ApiError(400, "STATE_MISMATCH", "연결 요청을 확인할 수 없습니다.");
    }
    const fail = (e: ApiError): never => {
      this.repo.revertConnecting(GOOGLE, pending.previousStatus);
      throw e;
    };
    if (q.error !== undefined) fail(new ApiError(400, "ACCESS_DENIED", "Google 연결이 취소되었습니다."));
    if (q.code === undefined) fail(new ApiError(400, "VALIDATION_ERROR", "요청 값을 확인해 주세요."));
    if (!this.keys.unlocked) fail(new ApiError(423, "VAULT_LOCKED", "보관함이 잠겨 있습니다."));
    if (!this.client) fail(new ApiError(502, "GOOGLE_TOKEN_EXCHANGE_FAILED", "Google 연결을 마치지 못했습니다."));

    let tokens: GoogleTokenResponse;
    try {
      tokens = await this.api.exchangeCode(
        { code: q.code!, codeVerifier: pending.codeVerifier, redirectUri: pending.redirectUri, client: this.client! },
        AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
      );
    } catch {
      return fail(new ApiError(502, "GOOGLE_TOKEN_EXCHANGE_FAILED", "Google 연결을 마치지 못했습니다."));
    }

    const email = emailOf(tokens.idToken);
    if (!this.keys.unlocked || tokens.refreshToken === null || email === null) {
      await this.revokeQuietly(tokens.refreshToken ?? tokens.accessToken);
      if (!this.keys.unlocked) fail(new ApiError(423, "VAULT_LOCKED", "보관함이 잠겨 있습니다."));
      fail(new ApiError(502, "GOOGLE_TOKEN_EXCHANGE_FAILED", "Google 연결을 마치지 못했습니다."));
    }
    const granted = tokens.scope.split(/\s+/).filter((s) => FEATURE_SCOPES.includes(s));
    const now = this.clock.now();
    // 옛 연결의 갱신이 늦게 끝나도 새 토큰을 덮지 못하게 세대를 올린다.
    this.access.cutOff();
    this.db.tx(() =>
      this.repo.saveConnection({
        connectorId: GOOGLE,
        token: {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken!,
          expiresAt: now + tokens.expiresIn,
        },
        account: { email: email! },
        grantedScopes: FEATURE_SCOPES.filter((s) => granted.includes(s)),
        now,
      }),
    );
    this.notifications.resolve(CONNECTOR_EXPIRED_KEY);
  }

  /**
   * F-04 연결 해제. 토큰을 메모리로 읽고 DB에서 지워 커밋한 뒤 Google에 폐기를 요청한다.
   * 폐기가 실패해도 로컬에는 토큰이 남지 않는다. 진행 중인 호출은 취소하고 세대를 올린다.
   */
  async disconnect(): Promise<DisconnectResponse> {
    const row = this.repo.find(GOOGLE);
    if (!row) throw new Error("connector row is missing");
    const hasToken = this.repo.hasToken(GOOGLE);
    if (row.status === "NOT_CONNECTED" || (row.status === "CONNECTING" && !hasToken)) {
      throw new ApiError(409, "GOOGLE_NOT_CONNECTED", "연결된 Google 계정이 없습니다.");
    }
    // 열리지 않으면 여기서 422가 나고 아무것도 바뀌지 않는다.
    const token = this.repo.token(GOOGLE);
    const now = this.clock.now();

    this.states.clear();
    this.access.cutOff();
    this.db.tx(() => this.repo.clearConnection(GOOGLE));
    this.notifications.resolve(CONNECTOR_EXPIRED_KEY);

    const tokenRevoked = token === null ? false : await this.revokeQuietly(token.refreshToken);
    return {
      connectorId: GOOGLE,
      status: "NOT_CONNECTED",
      tokenRevoked,
      disconnectedAt: new Date(now * 1000).toISOString().replace(".000Z", "Z"),
    };
  }

  /** 토큰 폐기를 시도한다(5초 제한). 실패해도 예외를 던지지 않는다. 폐기했으면 true */
  async revokeQuietly(token: string): Promise<boolean> {
    try {
      await this.api.revoke(token, AbortSignal.timeout(REVOKE_TIMEOUT_MS));
      return true;
    } catch {
      return false;
    }
  }

  /** 실제로 열린 포트의 127.0.0.1 콜백 주소 */
  redirectUri(): string {
    const address = this.adapterHost.httpAdapter.getHttpServer().address() as AddressInfo | null;
    if (!address || typeof address !== "object") throw new Error("server is not listening");
    return `http://127.0.0.1:${address.port}${CALLBACK_PATH}`;
  }

  private fallbackStatus(): ConnectorStatus {
    return this.repo.hasToken(GOOGLE) ? "CONNECTED" : "NOT_CONNECTED";
  }
}

/** id_token(토큰 주소에서 TLS로 직접 받은 값)의 payload에서 이메일만 읽는다. 없으면 null */
function emailOf(idToken: string | null): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown };
    return typeof claims.email === "string" && claims.email.includes("@") ? claims.email : null;
  } catch {
    return null;
  }
}
