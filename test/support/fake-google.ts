import type { Type } from "@nestjs/common";
import { GoogleApi } from "../../src/connector/google-api.js";
import { GoogleAuthApi, GoogleHttpError, type GoogleTokenResponse } from "../../src/connector/google-auth.api.js";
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
export const googleOverrides = (api: FakeGoogleAuthApi, rest?: FakeGoogleApi): [symbol | Type, unknown][] => [
  [GOOGLE_OAUTH_CLIENT, TEST_CLIENT],
  [GoogleAuthApi as unknown as Type, api],
  ...(rest ? [[GoogleApi as unknown as Type, rest] as [Type, unknown]] : []),
];

/** 가짜 Google REST(GET). 실제 네트워크를 부르지 않는다. */
export class FakeGoogleApi extends GoogleApi {
  get = vi.fn<GoogleApi["get"]>();
}

/** Gmail 메일(format=full에서 body를 뺀 모양) */
export interface FakeGmailMessage {
  id: string;
  threadId?: string;
  subject?: string;
  from?: string;
  internalDate?: number;
  snippet?: string;
  parts?: { mimeType: string; filename?: string; parts?: { mimeType: string; filename?: string }[] }[];
}

export const gmailMessageJson = (m: FakeGmailMessage): Record<string, unknown> => ({
  id: m.id,
  threadId: m.threadId ?? m.id,
  snippet: m.snippet ?? "",
  internalDate: String(m.internalDate ?? Date.UTC(2026, 10, 28, 0, 0, 0)),
  payload: {
    mimeType: m.parts ? "multipart/mixed" : "text/plain",
    filename: "",
    headers: [
      ...(m.subject === undefined ? [] : [{ name: "Subject", value: m.subject }]),
      ...(m.from === undefined ? [] : [{ name: "From", value: m.from }]),
    ],
    ...(m.parts ? { parts: m.parts.map((p) => ({ filename: "", ...p })) } : {}),
  },
});

/** Gmail 목록·상세 경로에 맞춰 답한다. */
export function routeGmail(
  api: FakeGoogleApi,
  messages: FakeGmailMessage[],
  options: { nextPageToken?: string } = {},
): void {
  api.get.mockImplementation(async (url) => {
    const u = new URL(url);
    const path = u.pathname.replace("/gmail/v1/users/me/messages", "");
    if (path === "") {
      return {
        ...(messages.length ? { messages: messages.map((m) => ({ id: m.id, threadId: m.threadId ?? m.id })) } : {}),
        ...(options.nextPageToken ? { nextPageToken: options.nextPageToken } : {}),
        resultSizeEstimate: messages.length,
      };
    }
    const found = messages.find((m) => `/${m.id}` === path);
    if (!found) throw new GoogleHttpError(404);
    return gmailMessageJson(found);
  });
}
