import { Controller, Get, type INestApplication } from "@nestjs/common";
import request from "supertest";
import { KeyStore } from "../src/core/key-store.js";
import { VaultCrypto } from "../src/vault/vault-crypto.js";
import { reopenTestApp } from "./support/reopen-app.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

// scrypt(N=2^17)를 실제 값으로 여러 번 돌리므로 넉넉히 잡는다.
vi.setConfig({ testTimeout: 60_000 });

const URL = "/api/vault/unlock";
// 가상 인물 김로비의 시험용 비밀번호
const PASSWORD = "roby-demo-password";
const WRONG = "roby-wrong-password";

/** 잠금 해제가 필요한 API 대신 쓰는 시험용 경로 (B-01이 생기면 B-01로 확인할 수 있다). */
@Controller()
class LockedProbeController {
  @Get("test/a-03/probe")
  probe(): { ok: true } {
    return { ok: true };
  }
}

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

describe("A-03 보관함 잠금 해제", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp({ controllers: [LockedProbeController] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await t.close();
  });

  const http = (app: INestApplication = t.app) => request(app.getHttpServer());
  const unlock = (body: unknown, app?: INestApplication) =>
    http(app)
      .post(URL)
      .set(AUTH)
      .send(body as object);
  const meta = () =>
    t.db.conn.prepare("SELECT failed_attempts, locked_until FROM vault_meta WHERE id = 1").get() as {
      failed_attempts: number;
      locked_until: number | null;
    };

  /** A-02로 설정한 뒤 잠근 상태로 만든다. */
  async function setupAndLock(): Promise<void> {
    const res = await http().post("/api/vault/setup").set(AUTH).send({ password: PASSWORD, passwordConfirm: PASSWORD });
    expect(res.status).toBe(201);
    t.keys.close();
  }

  it("맞는 비밀번호는 200이고 명세 예시와 같은 구조다", async () => {
    await setupAndLock();
    const res = await unlock({ password: PASSWORD, autoLockMinutes: 30 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "UNLOCKED",
      unlockedAt: iso(t.clock.now()),
      autoLockAt: iso(t.clock.now() + 30 * 60),
    });
    expect(t.keys.unlocked).toBe(true);
    expect((await http().get("/api/test/a-03/probe").set(AUTH)).status).toBe(200);

    const status = await http().get("/api/system/status").set(AUTH);
    expect(status.body.vault).toEqual({
      initialized: true,
      status: "UNLOCKED",
      autoLockAt: iso(t.clock.now() + 30 * 60),
    });
  });

  it("autoLockMinutes를 빼거나 null이면 30분", async () => {
    await setupAndLock();
    const omitted = await unlock({ password: PASSWORD });
    expect(omitted.status).toBe(200);
    expect(omitted.body.autoLockAt).toBe(iso(t.clock.now() + 30 * 60));
    const nulled = await unlock({ password: PASSWORD, autoLockMinutes: null });
    expect(nulled.status).toBe(200);
    expect(nulled.body.autoLockAt).toBe(iso(t.clock.now() + 30 * 60));
  });

  it("A-02로 설정한 보관함을 앱을 다시 띄운 뒤 같은 비밀번호로 연다", async () => {
    await setupAndLock();
    expect((await unlock({ password: PASSWORD })).status).toBe(200);
    const fieldKey = t.keys.subkey("field-enc");

    const again = await reopenTestApp(t);
    try {
      expect(again.get(KeyStore).unlocked).toBe(false);
      expect((await unlock({ password: WRONG }, again)).status).toBe(401);
      const res = await unlock({ password: PASSWORD, autoLockMinutes: 5 }, again);
      expect(res.status).toBe(200);
      expect(res.body.autoLockAt).toBe(iso(t.clock.now() + 5 * 60));
      // 같은 DEK가 열렸다.
      expect(again.get(KeyStore).subkey("field-enc").equals(fieldKey)).toBe(true);
    } finally {
      await again.close();
    }
  });

  it("틀린 비밀번호는 401 WRONG_PASSWORD이고 실패 횟수가 쌓인다. 맞으면 0으로 돌아간다", async () => {
    await setupAndLock();
    const res = await unlock({ password: WRONG });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: "WRONG_PASSWORD", message: "비밀번호가 올바르지 않습니다." } });
    expect(JSON.stringify(res.body)).not.toContain(WRONG);
    expect(t.keys.unlocked).toBe(false);
    expect(meta()).toEqual({ failed_attempts: 1, locked_until: null });

    await unlock({ password: WRONG });
    expect(meta().failed_attempts).toBe(2);
    expect((await unlock({ password: PASSWORD })).status).toBe(200);
    expect(meta()).toEqual({ failed_attempts: 0, locked_until: null });
  });

  it("이미 열려 있어도 비밀번호를 검사하고 자동 잠금 시각을 새로 잡는다", async () => {
    await setupAndLock();
    expect((await unlock({ password: PASSWORD, autoLockMinutes: 30 })).status).toBe(200);
    t.clock.value += 60;
    const wrong = await unlock({ password: WRONG });
    expect(wrong.status).toBe(401);
    // 틀려도 이미 열린 보관함은 그대로 둔다.
    expect(t.keys.unlocked).toBe(true);
    const res = await unlock({ password: PASSWORD, autoLockMinutes: 10 });
    expect(res.status).toBe(200);
    expect(res.body.autoLockAt).toBe(iso(t.clock.now() + 10 * 60));
  });

  it("5번 틀리면 429이고 앱을 다시 띄워도 남은 시간이 유지된다", async () => {
    await setupAndLock();
    for (let i = 0; i < 5; i++) expect((await unlock({ password: WRONG })).status).toBe(401);
    expect(meta()).toEqual({ failed_attempts: 5, locked_until: t.clock.now() + 30 });

    const blocked = await unlock({ password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: { code: "TOO_MANY_ATTEMPTS", message: expect.any(String) } });
    expect(t.keys.unlocked).toBe(false);
    // 막힌 동안의 요청은 실패 횟수를 늘리지 않는다.
    expect(meta().failed_attempts).toBe(5);

    const again = await reopenTestApp(t);
    try {
      t.clock.value += 29;
      expect((await unlock({ password: PASSWORD }, again)).status).toBe(429);
      t.clock.value += 1;
      // 막힌 시간이 지나면 다시 시도할 수 있고, 6번째 실패는 60초를 막는다.
      expect((await unlock({ password: WRONG }, again)).status).toBe(401);
      expect(meta()).toEqual({ failed_attempts: 6, locked_until: t.clock.now() + 60 });
      t.clock.value += 60;
      expect((await unlock({ password: PASSWORD }, again)).status).toBe(200);
      expect(meta()).toEqual({ failed_attempts: 0, locked_until: null });
    } finally {
      await again.close();
    }
  });

  it("막는 시간은 두 배씩 늘고 15분을 넘지 않는다", async () => {
    await setupAndLock();
    // 실패 횟수를 늘려 놓고 마지막 한 번만 실제로 틀린다.
    t.db.conn.prepare("UPDATE vault_meta SET failed_attempts = 12").run();
    expect((await unlock({ password: WRONG })).status).toBe(401);
    expect(meta()).toEqual({ failed_attempts: 13, locked_until: t.clock.now() + 900 });
  });

  it("틀린 요청 10개를 동시에 보내도 검사되는 것은 5개 이하", async () => {
    await setupAndLock();
    const derive = vi.spyOn(t.app.get(VaultCrypto), "deriveKek");
    const results = await Promise.all(Array.from({ length: 10 }, () => unlock({ password: WRONG })));
    const statuses = results.map((r) => r.status);
    expect(derive.mock.calls.length).toBeLessThanOrEqual(5);
    expect(statuses.filter((s) => s === 401)).toHaveLength(derive.mock.calls.length);
    expect(statuses.filter((s) => s === 429)).toHaveLength(10 - derive.mock.calls.length);
    expect(meta().failed_attempts).toBe(derive.mock.calls.length);
  });

  it("wrapped_dek 길이를 자르면 422 INTEGRITY_FAILED", async () => {
    await setupAndLock();
    t.db.conn.prepare("UPDATE vault_meta SET wrapped_dek = substr(wrapped_dek, 1, 40)").run();
    const res = await unlock({ password: PASSWORD });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: { code: "INTEGRITY_FAILED", message: expect.any(String) } });
    expect(t.keys.unlocked).toBe(false);
  });

  it("wrapped_dek 내용이 바뀌면 형식은 맞으므로 401", async () => {
    await setupAndLock();
    const { wrapped_dek: blob } = t.db.conn.prepare("SELECT wrapped_dek FROM vault_meta").get() as {
      wrapped_dek: Buffer;
    };
    const changed = Buffer.from(blob);
    changed[40] = changed[40]! ^ 1;
    t.db.conn.prepare("UPDATE vault_meta SET wrapped_dek = ?").run(changed);
    expect((await unlock({ password: PASSWORD })).status).toBe(401);
  });

  it("자동 잠금 시각이 지나면 잠금 해제가 필요한 API가 423", async () => {
    await setupAndLock();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect((await unlock({ password: PASSWORD, autoLockMinutes: 5 })).status).toBe(200);
    // 요청을 보내면 자동 잠금이 늦춰지므로(마지막 사용 기준) 열려 있는지는 직접 본다.
    vi.advanceTimersByTime(5 * 60_000 - 1);
    expect(t.keys.unlocked).toBe(true);
    vi.advanceTimersByTime(1);
    vi.useRealTimers();
    const res = await http().get("/api/test/a-03/probe").set(AUTH);
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe("VAULT_LOCKED");
    const status = await http().get("/api/system/status").set(AUTH);
    expect(status.body.vault).toEqual({ initialized: true, status: "LOCKED", autoLockAt: null });
  });

  it("쓰는 동안에는 자동 잠금 시각이 늦춰지고, 쓰지 않으면 그 시각에 잠긴다", async () => {
    await setupAndLock();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect((await unlock({ password: PASSWORD, autoLockMinutes: 5 })).status).toBe(200);
    const later = async (minutes: number) => {
      vi.advanceTimersByTime(minutes * 60_000);
      t.clock.value += minutes * 60;
    };

    await later(4);
    expect((await http().get("/api/test/a-03/probe").set(AUTH)).status).toBe(200);
    const status = await http().get("/api/system/status").set(AUTH);
    expect(status.body.vault.autoLockAt).toBe(iso(t.clock.now() + 5 * 60));

    // 처음 예약(5분)을 지나도 4분 전에 썼으므로 열려 있다.
    await later(4);
    expect((await http().get("/api/test/a-03/probe").set(AUTH)).status).toBe(200);

    await later(5);
    vi.useRealTimers();
    expect((await http().get("/api/test/a-03/probe").set(AUTH)).status).toBe(423);
  });

  it("보관함이 없으면 409 VAULT_NOT_INITIALIZED", async () => {
    const res = await unlock({ password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: { code: "VAULT_NOT_INITIALIZED", message: expect.any(String) } });
  });

  it("값이 빠졌거나 범위를 벗어나면 400", async () => {
    await setupAndLock();
    for (const body of [
      {},
      { password: "" },
      { password: 12345678 },
      { password: "x".repeat(129) },
      { password: PASSWORD, autoLockMinutes: 4 },
      { password: PASSWORD, autoLockMinutes: 241 },
      { password: PASSWORD, autoLockMinutes: 10.5 },
      { password: PASSWORD, autoLockMinutes: "30" },
    ]) {
      const res = await unlock(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect(meta().failed_attempts).toBe(0);
  });

  it("정의되지 않은 본문 필드는 400", async () => {
    const res = await unlock({ password: PASSWORD, remember: true });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String), details: { fields: ["remember"] } },
    });
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const res = await http().post(`${URL}?force=1`).set(AUTH).send({ password: PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["force"] });
  });

  it("세션 토큰이 없으면 401 SESSION_INVALID", async () => {
    await setupAndLock();
    const res = await http().post(URL).send({ password: PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("SESSION_INVALID");
    expect(meta().failed_attempts).toBe(0);
  });
});
