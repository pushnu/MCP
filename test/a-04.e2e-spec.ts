import { Controller, Get } from "@nestjs/common";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { LockRegistry } from "../src/vault/lock-registry.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

vi.setConfig({ testTimeout: 30_000 });

const URL = "/api/vault/lock";
const PASSWORD = "roby-demo-password";
const OP_ID = "7f3a1c52-8d0e-4b6a-9c41-2e5f80a7d913";

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/** docs/api/README.md에서 사용자가 "앱 세션 + 잠금 해제"인 API 목록을 읽는다. */
function lockedApis(): { id: string; method: string; url: string }[] {
  const text = readFileSync(join(import.meta.dirname, "..", "docs", "api", "README.md"), "utf8");
  const out: { id: string; method: string; url: string }[] = [];
  for (const m of text.matchAll(
    /^\| ([A-I]-\d{2}) \| [^|]+ \| (GET|POST|PUT|PATCH|DELETE) \| `([^`]+)` \| ([^|]+) \|/gm,
  ))
    if (m[4]!.trim() === "앱 세션 + 잠금 해제") out.push({ id: m[1]!, method: m[2]!, url: m[3]! });
  return out;
}

/** 잠금 해제가 필요한 시험용 경로 */
@Controller()
class LockedProbeController {
  @Get("test/a-04/probe")
  probe(): { ok: true } {
    return { ok: true };
  }
}

describe("A-04 보관함 잠금", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp({ controllers: [LockedProbeController] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const lock = () => http().post(URL).set(AUTH);
  const audits = () =>
    t.db.conn.prepare("SELECT actor, channel, action, result, target_type FROM audit_logs ORDER BY id").all();

  async function setupVault(): Promise<void> {
    const res = await http().post("/api/vault/setup").set(AUTH).send({ password: PASSWORD, passwordConfirm: PASSWORD });
    expect(res.status).toBe(201);
  }

  it("열린 보관함을 잠그면 200이고 명세 예시와 같은 구조다", async () => {
    await setupVault();
    t.clock.value += 120;
    const res = await lock();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "LOCKED", lockedAt: iso(t.clock.now()), interruptedOperations: [] });
    expect(t.keys.unlocked).toBe(false);

    const status = await http().get("/api/system/status").set(AUTH);
    expect(status.body.vault).toEqual({ initialized: true, status: "LOCKED", autoLockAt: null });
    expect(audits()).toEqual([
      { actor: "USER", channel: "HTTP", action: "VAULT_SETUP", result: "SUCCEEDED", target_type: "VAULT" },
      { actor: "USER", channel: "HTTP", action: "VAULT_LOCKED", result: "SUCCEEDED", target_type: "VAULT" },
    ]);
  });

  it("잠근 뒤 잠금 해제가 필요한 API는 모두 423", async () => {
    await setupVault();
    expect((await http().get("/api/test/a-04/probe").set(AUTH)).status).toBe(200);
    expect((await lock()).status).toBe(200);

    const apis = lockedApis();
    expect(apis).toHaveLength(35);
    expect((await http().get("/api/test/a-04/probe").set(AUTH)).status).toBe(423);
    for (const api of apis) {
      const url = api.url.replace(/\{[^}]+\}/g, "X_1");
      const res = await http()[api.method.toLowerCase() as "get"](url).set(AUTH);
      // 아직 만들지 않은 API는 경로가 없어 404다. 만든 API는 모두 423이어야 한다.
      expect([423, 404], `${api.id} ${api.method} ${api.url}`).toContain(res.status);
      if (res.status === 423) expect(res.body.error.code).toBe("VAULT_LOCKED");
    }
  });

  it("두 번 연속 호출해도 200이고 두 번째는 빈 배열이다", async () => {
    await setupVault();
    expect((await lock()).status).toBe(200);
    const again = await lock();
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ status: "LOCKED", lockedAt: iso(t.clock.now()), interruptedOperations: [] });
    // 상태가 바뀐 첫 번째만 감사 기록을 남긴다.
    expect(audits().filter((a) => (a as { action: string }).action === "VAULT_LOCKED")).toHaveLength(1);
  });

  it("보관함을 설정하기 전에도 200", async () => {
    const res = await lock();
    expect(res.status).toBe(200);
    expect(res.body.interruptedOperations).toEqual([]);
  });

  it("진행 중 작업에 취소를 요청하고 결과를 interruptedOperations에 담는다", async () => {
    await setupVault();
    const registry = t.app.get(LockRegistry);
    const cancelled = vi.fn(() => Promise.resolve("CANCELLED" as const));
    const finished = vi.fn(() => Promise.resolve("COMPLETED_BEFORE_LOCK" as const));
    registry.register({ operationId: OP_ID, type: "ANALYSIS", cancel: cancelled });
    const done = registry.register({ operationId: "op-2", type: "DRAFT_CREATE", cancel: finished });
    const gone = registry.register({ operationId: "op-3", type: "EVENT_CREATE", cancel: vi.fn() });
    gone();

    const res = await lock();
    expect(res.status).toBe(200);
    expect(res.body.interruptedOperations).toEqual([
      { operationId: OP_ID, type: "ANALYSIS", result: "CANCELLED" },
      { operationId: "op-2", type: "DRAFT_CREATE", result: "COMPLETED_BEFORE_LOCK" },
    ]);
    expect(cancelled).toHaveBeenCalledTimes(1);
    done();
    // 잠금 처리가 끝나면 작업 목록은 비어 있다.
    expect((await lock()).body.interruptedOperations).toEqual([]);
  });

  it("잠근 뒤에 저장을 시도하면 FieldCrypto가 423을 던져 저장되지 않는다", async () => {
    await setupVault();
    const crypto = t.app.get(FieldCrypto);
    // 외부 호출에서 돌아온 작업이 잠긴 뒤 결과를 저장하려는 상황
    let pending: () => void = () => {};
    const resultSaved = new Promise<unknown>((resolve) => {
      pending = () => {
        try {
          resolve(crypto.seal("분석 결과", "analyses|x|1|result"));
        } catch (e) {
          resolve(e);
        }
      };
    });
    t.app.get(LockRegistry).register({
      operationId: OP_ID,
      type: "ANALYSIS",
      cancel: () => Promise.resolve("CANCELLED"),
    });
    expect((await lock()).status).toBe(200);
    pending();
    expect(await resultSaved).toMatchObject({ code: "VAULT_LOCKED" });
  });

  it("잠그는 동안에는 새 작업을 등록할 수 없다", async () => {
    await setupVault();
    const registry = t.app.get(LockRegistry);
    let registerDuringLock: unknown;
    registry.register({
      operationId: OP_ID,
      type: "ANALYSIS",
      cancel: () => {
        try {
          registry.register({ operationId: "late", type: "ANALYSIS", cancel: vi.fn() });
        } catch (e) {
          registerDuringLock = e;
        }
        return Promise.resolve("CANCELLED");
      },
    });
    expect((await lock()).status).toBe(200);
    expect(registerDuringLock).toMatchObject({ code: "VAULT_LOCKED" });
  });

  it("자동 잠금도 같은 경로를 탄다", async () => {
    await setupVault();
    t.keys.close();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect(
      (await http().post("/api/vault/unlock").set(AUTH).send({ password: PASSWORD, autoLockMinutes: 5 })).status,
    ).toBe(200);
    const cancel = vi.fn(() => Promise.resolve("CANCELLED" as const));
    t.app.get(LockRegistry).register({ operationId: OP_ID, type: "ANALYSIS", cancel });

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(t.keys.unlocked).toBe(false));
    expect(cancel).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(audits().at(-1)).toEqual({
        actor: "SYSTEM",
        channel: "INTERNAL",
        action: "VAULT_LOCKED",
        result: "SUCCEEDED",
        target_type: "VAULT",
      }),
    );
    expect((await http().get("/api/test/a-04/probe").set(AUTH)).status).toBe(423);
  });

  it("잠근 뒤 다시 잠금 해제할 수 있다", async () => {
    await setupVault();
    expect((await lock()).status).toBe(200);
    expect((await http().post("/api/vault/unlock").set(AUTH).send({ password: PASSWORD })).status).toBe(200);
    expect((await http().get("/api/test/a-04/probe").set(AUTH)).status).toBe(200);
  });

  it("정의되지 않은 본문 필드는 400", async () => {
    await setupVault();
    const res = await lock().send({ force: true });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String), details: { fields: ["force"] } },
    });
    expect(t.keys.unlocked).toBe(true);
  });

  it("정의되지 않은 쿼리는 400", async () => {
    await setupVault();
    const res = await http().post(`${URL}?all=1`).set(AUTH);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["all"] });
    expect(t.keys.unlocked).toBe(true);
  });

  it("세션 토큰이 없으면 401이고 잠그지 않는다", async () => {
    await setupVault();
    const res = await http().post(URL);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("SESSION_INVALID");
    expect(t.keys.unlocked).toBe(true);
  });
});
