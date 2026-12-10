import type { GoogleOAuthClient } from "./google-oauth.config.js";

/** Google 토큰 주소의 응답에서 쓰는 값 */
export interface GoogleTokenResponse {
  accessToken: string;
  /** 처음 동의(prompt=consent)에서만 온다. 없으면 연결 실패로 본다. */
  refreshToken: string | null;
  /** access token 유효 시간(초) */
  expiresIn: number;
  /** 실제로 허용된 권한(공백 구분) */
  scope: string;
  idToken: string | null;
}

/**
 * Google OAuth 네트워크 호출. 시험에서는 가짜로 바꾼다(실제 네트워크 금지).
 * 실패하면 예외를 던진다. 예외 메시지에 토큰·코드를 넣지 않는다.
 */
export abstract class GoogleAuthApi {
  abstract exchangeCode(
    input: { code: string; codeVerifier: string; redirectUri: string; client: GoogleOAuthClient },
    signal: AbortSignal,
  ): Promise<GoogleTokenResponse>;

  /** 토큰 폐기. access·refresh 어느 것이든 된다. */
  abstract revoke(token: string, signal: AbortSignal): Promise<void>;

  /** refresh token으로 access token을 새로 받는다. refresh token이 무효(invalid_grant)면 GoogleInvalidGrantError */
  abstract refresh(
    input: { refreshToken: string; client: GoogleOAuthClient },
    signal: AbortSignal,
  ): Promise<GoogleTokenResponse>;
}

/** refresh token이 폐기·만료됨(invalid_grant). 다시 연결해야 한다. */
export class GoogleInvalidGrantError extends Error {
  constructor() {
    super("google refresh token is no longer valid");
  }
}

/** Google API가 오류 상태로 답함. 응답 본문은 담지 않는다. */
export class GoogleHttpError extends Error {
  /**
   * @param apiDisabled Google Cloud 프로젝트에서 그 API를 켜지 않아 거절했다(403).
   *   본문의 이유 코드만 보고 정하며 본문은 담지 않는다.
   */
  constructor(
    readonly status: number,
    readonly apiDisabled = false,
  ) {
    super(`google api ${status}`);
  }
}
