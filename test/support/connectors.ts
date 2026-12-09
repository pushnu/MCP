import { accountAad, GOOGLE_SCOPES, tokenAad } from "../../src/connector/envelopes.js";
import { FieldCrypto } from "../../src/core/field-crypto.js";
import type { TestApp } from "./test-app.js";

/** 시험용 가짜 토큰. 실제 Google 값이 아니다. */
export const FAKE_TOKENS = { accessToken: "fake-access-roby", refreshToken: "fake-refresh-roby" };

/** Google 연결 상태를 DB에 직접 넣는다(보관함이 풀려 있어야 한다). */
export function seedGoogle(
  t: TestApp,
  options: {
    status?: "CONNECTED" | "EXPIRED" | "ERROR" | "CONNECTING" | "NOT_CONNECTED";
    features?: (keyof typeof GOOGLE_SCOPES)[];
    email?: string;
    connectedAt?: number | null;
    lastUsedAt?: number | null;
  } = {},
): void {
  const crypto = t.app.get(FieldCrypto);
  const status = options.status ?? "CONNECTED";
  const scopes = (options.features ?? ["GMAIL_READ", "CALENDAR_READ"]).map((f) => GOOGLE_SCOPES[f]);
  const withToken = status !== "NOT_CONNECTED";
  t.db.conn
    .prepare(
      `UPDATE connectors SET status = ?, granted_scopes = ?, account_ciphertext = ?, token_ciphertext = ?,
              connected_at = ?, last_used_at = ? WHERE connector_id = 'google'`,
    )
    .run(
      status,
      JSON.stringify(withToken ? scopes : []),
      withToken ? crypto.sealJson({ email: options.email ?? "roby@example.test" }, accountAad("google")) : null,
      withToken ? crypto.sealJson({ ...FAKE_TOKENS, expiresAt: t.clock.now() + 3600 }, tokenAad("google")) : null,
      options.connectedAt === undefined ? t.clock.now() : options.connectedAt,
      options.lastUsedAt ?? null,
    );
}
