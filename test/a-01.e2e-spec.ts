import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/system/status";
const APP_VERSION = (
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as { version: string }
).version;
// 가상 인물 김로비의 가짜 계정 값. 응답에 섞여 나오면 안 된다.
const FAKE_ACCOUNT = "kim.roby@example.com";

/** A-02를 거치지 않고 보관함 최초 설정이 끝난 상태를 만든다. */
function insertVaultMeta(t: TestApp): void {
  t.db.conn
    .prepare(
      `INSERT INTO vault_meta(id, public_id, kdf_salt, kdf_n, kdf_r, kdf_p, wrapped_dek, created_at)
       VALUES (1, ?, ?, 131072, 8, 1, ?, ?)`,
    )
    .run(randomUUID(), randomBytes(16), randomBytes(61), t.clock.now());
}

describe("A-01 앱 상태 조회", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(async () => {
    await t.close();
  });

  it("설정 전에는 UNINITIALIZED이고 명세 예시와 같은 구조로 200", async () => {
    const res = await request(t.app.getHttpServer()).get(URL).set(AUTH);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      appVersion: APP_VERSION,
      backend: { status: "READY", message: null },
      db: { status: "READY", schemaVersion: 2, encrypted: true },
      vault: { initialized: false, status: "UNINITIALIZED", autoLockAt: null },
      connectors: { google: "NOT_CONNECTED" },
      ai: { configured: false },
      serverTime: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
  });

  it("설정 후 잠겨 있으면 LOCKED이고 autoLockAt은 null", async () => {
    insertVaultMeta(t);
    const res = await request(t.app.getHttpServer()).get(URL).set(AUTH);
    expect(res.status).toBe(200);
    expect(res.body.vault).toEqual({ initialized: true, status: "LOCKED", autoLockAt: null });
  });

  it("잠금을 풀면 UNLOCKED", async () => {
    insertVaultMeta(t);
    t.unlock();
    const res = await request(t.app.getHttpServer()).get(URL).set(AUTH);
    expect(res.status).toBe(200);
    expect(res.body.vault.initialized).toBe(true);
    expect(res.body.vault.status).toBe("UNLOCKED");
    expect(res.body.vault).toHaveProperty("autoLockAt");
  });

  it("잠금 중에도 200이고 응답에 계정 값이 없다", async () => {
    insertVaultMeta(t);
    t.db.conn
      .prepare(
        `UPDATE connectors SET status = 'CONNECTED', account_ciphertext = ?, token_ciphertext = ?, connected_at = ?
          WHERE connector_id = 'google'`,
      )
      .run(Buffer.from(FAKE_ACCOUNT), Buffer.from("fake-token"), t.clock.now());
    const res = await request(t.app.getHttpServer()).get(URL).set(AUTH);
    expect(res.status).toBe(200);
    expect(res.body.connectors).toEqual({ google: "CONNECTED" });
    expect(JSON.stringify(res.body)).not.toContain(FAKE_ACCOUNT);
    expect(JSON.stringify(res.body)).not.toContain("fake-token");
    expect(Object.keys(res.body).sort()).toEqual(
      ["ai", "appVersion", "backend", "connectors", "db", "serverTime", "vault"].sort(),
    );
  });

  it("세션 토큰이 없으면 401 SESSION_INVALID", async () => {
    const res = await request(t.app.getHttpServer()).get(URL);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: "SESSION_INVALID", message: expect.any(String) } });
  });

  it("틀린 세션 토큰은 401", async () => {
    const res = await request(t.app.getHttpServer()).get(URL).set("Authorization", "Bearer wrong");
    expect(res.status).toBe(401);
  });

  it("정의되지 않은 쿼리는 400 VALIDATION_ERROR", async () => {
    const res = await request(t.app.getHttpServer()).get(`${URL}?extra=1`).set(AUTH);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String), details: { fields: ["extra"] } },
    });
  });
});
