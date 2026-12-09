import { Inject, Injectable } from "@nestjs/common";
import { KeyStore } from "../core/key-store.js";
import { maskValue } from "../profile/mask.js";
import { ConnectorRepository } from "./connector.repository.js";
import { GOOGLE_SCOPES } from "./envelopes.js";
import { GoogleOAuthService } from "./google-oauth.service.js";
import type { ConnectorListResponse } from "./responses.js";

const toIsoSeconds = (seconds: number | null): string | null =>
  seconds === null ? null : new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

@Injectable()
export class ConnectorService {
  constructor(
    @Inject(ConnectorRepository) private readonly repo: ConnectorRepository,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(GoogleOAuthService) private readonly oauth: GoogleOAuthService,
  ) {}

  /**
   * F-03 연결 상태 조회. Google에 확인 요청을 보내지 않는다.
   * 잠금 중이면 계정 암호문을 열지 않고 accountEmail=null. features는 CONNECTED이고 그 권한이 있을 때만 true.
   */
  list(): ConnectorListResponse {
    this.oauth.expireStale();
    return {
      items: this.repo.all().map((c) => {
        const account = this.keys.unlocked && c.hasAccount ? this.repo.account(c.connectorId) : null;
        const has = (scope: string) => c.status === "CONNECTED" && c.grantedScopes.includes(scope);
        return {
          connectorId: c.connectorId,
          status: c.status,
          accountEmail: account ? maskValue("EMAIL", account.email) : null,
          grantedScopes: c.grantedScopes,
          features: { gmailRead: has(GOOGLE_SCOPES.GMAIL_READ), calendarRead: has(GOOGLE_SCOPES.CALENDAR_READ) },
          connectedAt: toIsoSeconds(c.connectedAt),
          lastUsedAt: toIsoSeconds(c.lastUsedAt),
        };
      }),
    };
  }

  /** G-02: 연결한 Google 계정 이메일(출처 키를 계정별로 나눌 때 쓴다). 없으면 null. 보관함이 풀려 있을 때만 부른다. */
  googleAccountEmail(): string | null {
    return this.repo.account("google")?.email ?? null;
  }
}
