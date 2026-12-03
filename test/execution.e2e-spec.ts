import { randomUUID } from "node:crypto";
import { ApiError } from "../src/common/api-error.js";
import { ExecutionService } from "../src/core/execution.service.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { createTestApp, type TestApp } from "./support/test-app.js";

describe("기반: 승인 실행 (ExecutionService)", () => {
  let t: TestApp;
  let exec: ExecutionService;

  /**
   * 시험용 승인 한 건을 APPROVED로 넣고 DB public_id(UUID)를 돌려준다.
   * ExecutionCommand.approvalId는 API ID(APR_…)가 아니라 fromApiId("APR", …)로 바꾼 UUID다.
   */
  function insertApproval(): string {
    const uuid = randomUUID();
    const crypto = t.app.get(FieldCrypto);
    const scope = crypto.sealJson({ title: "가상 일정" }, `approvals|${uuid}|1|scope`);
    t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'CALENDAR_CREATE', 'APPROVED', ?, 'hash', unixepoch(), unixepoch() + 1800)`,
      )
      .run(uuid, scope);
    return uuid;
  }

  const count = (sql: string) => (t.db.conn.prepare(sql).get() as { n: number }).n;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
    exec = t.app.get(ExecutionService);
  });
  afterEach(async () => {
    await t.close();
  });

  it("같은 operationId로 다시 요청하면 실행하지 않고 저장된 결과를 돌려준다", () => {
    const approvalId = insertApproval();
    const run = vi.fn(() => ({ status: 201, body: { eventId: "EVT_1" } }));
    const cmd = { approvalId, operationId: "op-1", actionType: "CALENDAR_CREATE" as const };

    const first = exec.execute(cmd, { verify: () => {}, run });
    const second = exec.execute(cmd, { verify: () => {}, run });

    expect(first).toEqual({ status: 201, body: { eventId: "EVT_1", alreadyProcessed: false } });
    expect(second).toEqual({ status: 200, body: { eventId: "EVT_1", alreadyProcessed: true } });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("같은 operationId에 다른 승인이면 409 OPERATION_MISMATCH", () => {
    const a = insertApproval();
    const b = insertApproval();
    const handler = { verify: () => {}, run: () => ({ status: 201, body: {} }) };
    exec.execute({ approvalId: a, operationId: "op-2", actionType: "CALENDAR_CREATE" }, handler);

    expect(() => exec.execute({ approvalId: b, operationId: "op-2", actionType: "CALENDAR_CREATE" }, handler)).toThrow(
      expect.objectContaining({ code: "OPERATION_MISMATCH" }),
    );
  });

  it("실행 중 예외가 나면 변경·실행 기록·승인 상태가 모두 되돌아간다", () => {
    const approvalId = insertApproval();
    expect(() =>
      exec.execute(
        { approvalId, operationId: "op-3", actionType: "CALENDAR_CREATE" },
        {
          verify: () => {},
          run: () => {
            t.db.conn.prepare("UPDATE app_counters SET value = value + 1 WHERE name = 'calendar'").run();
            throw new ApiError(409, "STALE_REVISION", "시험용 실패");
          },
        },
      ),
    ).toThrow(ApiError);

    expect(count("SELECT COUNT(*) AS n FROM operations")).toBe(0);
    expect(count("SELECT value AS n FROM app_counters WHERE name = 'calendar'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM approvals WHERE status = 'APPROVED'")).toBe(1);
  });

  it("승인 동작이 다르면 403 SCOPE_MISMATCH", () => {
    const approvalId = insertApproval();
    expect(() =>
      exec.execute(
        { approvalId, operationId: "op-4", actionType: "CALENDAR_DELETE" },
        { verify: () => {}, run: () => ({ status: 200, body: {} }) },
      ),
    ).toThrow(expect.objectContaining({ code: "SCOPE_MISMATCH" }));
  });
});
