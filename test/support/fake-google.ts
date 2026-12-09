import type { Type } from "@nestjs/common";
import { GoogleAuthApi, type GoogleTokenResponse } from "../../src/connector/google-auth.api.js";
import { GOOGLE_OAUTH_CLIENT } from "../../src/connector/google-oauth.config.js";

export const TEST_CLIENT = { clientId: "roby-test-client.apps.googleusercontent.com", clientSecret: null };

/** 서명 없는 가짜 id_token (payload만 읽는다) */
export const fakeIdToken = (email: string): string =>
  ["e30", Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url"), "sig"].join(".");

export const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
export const CALENDAR = "https://www.googleapis.com/auth/calendar.readonly";

/** 가짜 Google. 실제 네트워크를 부르지 않는다. */
export class FakeGoogleAuthApi extends GoogleAuthApi {
  exchangeCode = vi.fn<GoogleAuthApi["exchangeCode"]>();
  revoke = vi.fn<GoogleAuthApi["revoke"]>().mockResolvedValue(undefined);
  refresh = vi.fn<GoogleAuthApi["refresh"]>();

  /** 기본 성공 응답 */
  tokens(overrides: Partial<GoogleTokenResponse> = {}): GoogleTokenResponse {
    return {
      accessToken: "fake-access-roby",
      refreshToken: "fake-refresh-roby",
      expiresIn: 3600,
      scope: `openid email ${GMAIL} ${CALENDAR}`,
      idToken: fakeIdToken("roby@example.test"),
      ...overrides,
    };
  }
}

/** createTestApp의 overrides에 넣는다. */
export const googleOverrides = (api: FakeGoogleAuthApi): [symbol | Type, unknown][] => [
  [GOOGLE_OAUTH_CLIENT, TEST_CLIENT],
  [GoogleAuthApi as unknown as Type, api],
];
