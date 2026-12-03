import { randomUUID } from "node:crypto";
import { ApprovalInvalidator } from "../src/approval/approval-invalidator.js";
import { AuditService } from "../src/audit/audit.service.js";
import { CounterService } from "../src/core/counter.service.js";
import { NotificationService } from "../src/notification/notification.service.js";
import type { NewNotification } from "../src/notification/notification.types.js";
import { createTestApp, type TestApp } from "./support/test-app.js";

const NOTE: NewNotification = {
  type: "MISSING_ATTACHMENT",
  dedupeKey: "MISSING_ATTACHMENT|ANL_test|ASSIGNMENT",
  payload: { title: "첨부할 파일이 없습니다", message: null, target: null, dueAt: null },
};

describe("기반: 전역 서비스", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(async () => {
    await t.close();
  });

  it("CounterService.bump는 트랜잭션 안에서만 올린다", () => {
    const counters = t.app.get(CounterService);
    expect(() => counters.bump("profile")).toThrow();
    expect(t.db.tx(() => counters.bump("profile"))).toBe(1);
    expect(counters.get("profile")).toBe(1);
  });

  it("ApprovalInvalidator는 그 자료를 고정한 PENDING·APPROVED 승인만 무효로 만든다", () => {
    const insert = (status: string) => {
      const uuid = randomUUID();
      const { lastInsertRowid } = t.db.conn
        .prepare(
          `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
           VALUES (?, 'DOCUMENT_DRAFT', ?, x'01', 'h', unixepoch(), unixepoch() + 60)`,
        )
        .run(uuid, status);
      t.db.conn
        .prepare(
          `INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision)
           VALUES (?, 'PROFILE_FIELD', 'PHONE', 1)`,
        )
        .run(lastInsertRowid);
      return `APR_${uuid}`;
    };
    const approved = insert("APPROVED");
    insert("COMPLETED");

    const invalidator = t.app.get(ApprovalInvalidator);
    expect(() => invalidator.invalidate("PROFILE_FIELD", "PHONE")).toThrow();
    const ids = t.db.tx(() => invalidator.invalidate("PROFILE_FIELD", "PHONE"));

    expect(ids).toEqual([approved]);
    const row = t.db.conn
      .prepare("SELECT status, invalidated_reason FROM approvals WHERE public_id = ?")
      .get(approved.slice(4));
    expect(row).toEqual({ status: "INVALIDATED", invalidated_reason: "PROFILE_FIELD_CHANGED" });
  });

  it("AuditService.write는 코드 형식이 아닌 값을 거부한다", () => {
    const audit = t.app.get(AuditService);
    const base = { actor: "USER", channel: "HTTP", action: "DRAFT_CREATED", result: "SUCCEEDED" } as const;
    audit.write({ ...base, usedFields: ["NAME", "PHONE"] });
    expect(() => audit.write({ ...base, reasonCode: "김로비 010-1234-5678" })).toThrow();
    expect(() => audit.write({ ...base, usedFields: ["김로비"] })).toThrow();

    const rows = t.db.conn.prepare("SELECT used_fields FROM audit_logs").all();
    expect(rows).toEqual([{ used_fields: '["NAME","PHONE"]' }]);
  });

  it("NotificationService.open은 잠금 중에는 만들지 않고, 같은 키는 한 번만 만든다", () => {
    const notes = t.app.get(NotificationService);
    expect(notes.open(NOTE)).toBeNull();

    t.unlock();
    expect(notes.open(NOTE)).toMatch(/^NTF_/);
    expect(notes.open(NOTE)).toBeNull();

    notes.resolve(NOTE.dedupeKey);
    expect(notes.open(NOTE)).toMatch(/^NTF_/);
  });
});
