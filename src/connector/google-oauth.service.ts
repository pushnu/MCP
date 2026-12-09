import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { AddressInfo } from "node:net";
import { ApiError } from "../common/api-error.js";
import { ConnectorRepository, type ConnectorStatus } from "./connector.repository.js";
import { GOOGLE_SCOPES, type GoogleFeature } from "./envelopes.js";
import { GOOGLE_OAUTH_CLIENT, type GoogleOAuthClient } from "./google-oauth.config.js";
import { OAUTH_STATE_TTL_SECONDS, OAuthStateStore } from "./oauth-state.store.js";
import type { ConnectResponse } from "./responses.js";

const GOOGLE = "google";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
/** 계정 이메일을 id_token으로 받기 위한 권한. requestedScopes에는 넣지 않는다. */
const IDENTITY_SCOPES = ["openid", "email"];
export const CALLBACK_PATH = "/api/connectors/google/callback";

/** Google OAuth(PKCE) 흐름. F-01 시작, F-02 콜백, F-04 해제 */
@Injectable()
export class GoogleOAuthService implements OnModuleInit {
  constructor(
    @Inject(GOOGLE_OAUTH_CLIENT) private readonly client: GoogleOAuthClient | null,
    @Inject(ConnectorRepository) private readonly repo: ConnectorRepository,
    @Inject(OAuthStateStore) private readonly states: OAuthStateStore,
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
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
    const { state, codeChallenge } = this.states.issue(features, previous);
    this.repo.setStatus(GOOGLE, "CONNECTING");

    const params = new URLSearchParams({
      client_id: this.client.clientId,
      redirect_uri: this.redirectUri(),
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
