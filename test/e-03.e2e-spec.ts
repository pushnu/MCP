import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import request from "supertest";
import { ApiError } from "../src/common/api-error.js";
import { ExecutionService, type ActionType } from "../src/core/execution.service.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { demoAiResult } from "./support/analysis.js";
import { createDraftApproval, saveDemoProfile } from "./support/approvals.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TemplateFixture } from "./support/templates.js";

const REASON = "김로비가 직접 작성하기로 함";

describe("E-03 승인·거절 결정", () => {
  let t: TestApp;
  let fixture: TemplateFixture;
  let ai: FakeAnalysisProvider;

  beforeEach(async () => {
    fixture = new TemplateFixture();
    ai = new FakeAnalysisProvider();
    ai.analyze.mockResolvedValue(demoAiResult());
    t = await createTestApp({
      imports: [fakeAiModule(ai)],
      overrides: [fixture.override()],
      seed: (db) => seedTemplates(db),
    });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
    fixture.remove();
  });

  const http = () => request(t.app.getHttpServer());
  const decide = (approvalId: string, body: object) =>
    http().post(`/api/approvals/${approvalId}/decision`).set(AUTH).send(body);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const row = (approvalId: string) =>
    t.db.conn
      .prepare(
        "SELECT status, decided_at, expires_at, decision_reason_ciphertext, invalidated_reason FROM approvals WHERE public_id = ?",
      )
      .get(approvalId.slice(4)) as {
      status: string;
      decided_at: number | null;
      expires_at: number;
      decision_reason_ciphertext: Buffer | null;
      invalidated_reason: string | null;
    };
  async function pending() {
    await saveDemoProfile(t);
    return createDraftApproval(t);
  }

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      const res = await http()
        .post(`/api/approvals/APR_${randomUUID()}/decision`)
        .send({ decision: "APPROVE", scopeHash: "sha256:x" });
      expect(res.status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      const a = await pending();
      t.keys.close();
      expect((await decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash })).status).toBe(423);
    });

    it.each([
      ["허용하지 않은 결정", { decision: "MAYBE", scopeHash: "sha256:x" }],
      ["scopeHash 없음", { decision: "APPROVE" }],
      ["정의되지 않은 필드", { decision: "APPROVE", scopeHash: "sha256:x", approved: true }],
      ["201자 사유", { decision: "REJECT", scopeHash: "sha256:x", reason: "가".repeat(201) }],
    ])("%s는 400", async (_name, body) => {
      const a = await pending();
      const res = await decide(a.approvalId, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const a = await pending();
      const res = await http()
        .post(`/api/approvals/${a.approvalId}/decision?x=1`)
        .set(AUTH)
        .send({ decision: "APPROVE", scopeHash: a.scopeHash });
      expect(res.status).toBe(400);
    });

    it("없는 승인은 404", async () => {
      expect((await decide(`APR_${randomUUID()}`, { decision: "APPROVE", scopeHash: "sha256:x" })).status).toBe(404);
    });
  });

  it("승인하면 명세 예시와 같은 구조로 답하고 사용 기한을 지금부터 30분으로 다시 잡는다", async () => {
    const a = await pending();
    t.clock.value += 210;
    const res = await decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash, reason: null });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      approvalId: a.approvalId,
      status: "APPROVED",
      decidedAt: iso(t.clock.now()),
      expiresAt: iso(t.clock.now() + 1800),
    });
    expect(row(a.approvalId)).toEqual(
      expect.objectContaining({ status: "APPROVED", decided_at: t.clock.now(), decision_reason_ciphertext: null }),
    );
    const detail = (await http().get(`/api/approvals/${a.approvalId}`).set(AUTH)).body;
    expect(detail).toEqual(expect.objectContaining({ status: "APPROVED", expiresAt: iso(t.clock.now() + 1800) }));
  });

  it("APPROVE와 함께 온 사유는 저장하지 않는다", async () => {
    const a = await pending();
    await decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash, reason: REASON });
    expect(row(a.approvalId).decision_reason_ciphertext).toBeNull();
  });

  it("거절 사유가 저장되고 복호화하면 같다. DB 파일과 audit_logs에는 평문이 없다", async () => {
    const a = await pending();
    const res = await decide(a.approvalId, { decision: "REJECT", scopeHash: a.scopeHash, reason: REASON });
    expect(res.body).toEqual({
      approvalId: a.approvalId,
      status: "REJECTED",
      decidedAt: iso(t.clock.now()),
      expiresAt: null,
    });
    const stored = row(a.approvalId).decision_reason_ciphertext!;
    const plain = t.app
      .get(FieldCrypto)
      .open(stored, `approvals|${a.approvalId.slice(4)}|1|decision_reason`)
      .toString("utf8");
    expect(plain).toBe(REASON);

    t.db.conn.pragma("wal_checkpoint(TRUNCATE)");
    expect(readFileSync(t.db.conn.name).includes(Buffer.from(REASON, "utf8"))).toBe(false);
    const logs = t.db.conn.prepare("SELECT * FROM audit_logs").all();
    expect(JSON.stringify(logs)).not.toContain(REASON);
    expect(logs).toEqual(
      expect.arrayContaining([expect.objectContaining({ action: "APPROVAL_DECIDED", result: "SUCCEEDED" })]),
    );
  });

  it("빈 거절 사유는 저장하지 않는다", async () => {
    const a = await pending();
    await decide(a.approvalId, { decision: "REJECT", scopeHash: a.scopeHash, reason: "" });
    expect(row(a.approvalId)).toEqual(
      expect.objectContaining({ status: "REJECTED", decision_reason_ciphertext: null }),
    );
  });

  it("동시에 승인과 거절을 보내면 하나만 성공", async () => {
    const a = await pending();
    const results = await Promise.all([
      decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash }),
      decide(a.approvalId, { decision: "REJECT", scopeHash: a.scopeHash }),
    ]);
    expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe("APPROVAL_NOT_PENDING");
  });

  it("승인 화면을 연 뒤 PHONE을 바꾸면 409 SCOPE_CHANGED이고 이후 조회는 INVALIDATED", async () => {
    const a = await pending();
    const items = [
      {
        fieldId: "PHONE",
        key: "PHONE",
        label: null,
        category: "CONTACT",
        value: "010-1111-1111",
        validUntil: null,
        sourceDocumentId: null,
        revision: 1,
      },
    ];
    expect((await http().put("/api/profile/fields").set(AUTH).send({ items })).status).toBe(200);
    const res = await decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SCOPE_CHANGED");
    expect((await http().get(`/api/approvals/${a.approvalId}`).set(AUTH)).body.status).toBe("INVALIDATED");
  });

  it("무효화 없이 버전만 바뀐 자료도 승인할 때 다시 비교해 INVALIDATED로 남긴다", async () => {
    const a = await pending();
    t.db.conn.prepare("UPDATE form_templates SET version = 3 WHERE id = 2").run();
    const res = await decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SCOPE_CHANGED");
    expect(row(a.approvalId)).toEqual(
      expect.objectContaining({ status: "INVALIDATED", invalidated_reason: "SCOPE_CHANGED" }),
    );
  });

  it("사용자가 본 지문과 다르면 409 SCOPE_CHANGED", async () => {
    const a = await pending();
    const res = await decide(a.approvalId, { decision: "APPROVE", scopeHash: `sha256:${"0".repeat(64)}` });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SCOPE_CHANGED");
    expect(row(a.approvalId).status).toBe("PENDING");
  });

  it("만료된 승인은 결정할 수 없다", async () => {
    const a = await pending();
    t.clock.value += 1800;
    const res = await decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("APPROVAL_EXPIRED");
  });

  it("이미 결정한 승인은 409 APPROVAL_NOT_PENDING", async () => {
    const a = await pending();
    await decide(a.approvalId, { decision: "REJECT", scopeHash: a.scopeHash });
    const res = await decide(a.approvalId, { decision: "APPROVE", scopeHash: a.scopeHash });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("APPROVAL_NOT_PENDING");
  });

  it.each(["DOCUMENT_DRAFT", "CALENDAR_CREATE", "CALENDAR_UPDATE", "CALENDAR_DELETE"] as ActionType[])(
    "거절한 승인으로 %s 실행은 403",
    async (actionType) => {
      const a = await pending();
      await decide(a.approvalId, { decision: "REJECT", scopeHash: a.scopeHash });
      t.db.conn
        .prepare("UPDATE approvals SET action_type = ? WHERE public_id = ?")
        .run(actionType, a.approvalId.slice(4));
      const run = vi.fn();
      let error: unknown;
      try {
        t.app
          .get(ExecutionService)
          .execute(
            { approvalId: a.approvalId.slice(4), operationId: randomUUID(), actionType },
            { verify: vi.fn(), run },
          );
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).getStatus()).toBe(403);
      expect(run).not.toHaveBeenCalled();
    },
  );
});
