import { randomUUID } from "node:crypto";
import request from "supertest";
import { demoAiResult } from "./support/analysis.js";
import { createDraftApproval, saveDemoProfile } from "./support/approvals.js";
import { insertEvent, utc } from "./support/calendar.js";
import { demoCandidates } from "./support/candidates.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TemplateFixture } from "./support/templates.js";

describe("E-02 승인 상세 조회", () => {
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
  const get = (approvalId: string) => http().get(`/api/approvals/${approvalId}`).set(AUTH);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const statusInDb = (approvalId: string) =>
    (
      t.db.conn.prepare("SELECT status FROM approvals WHERE public_id = ?").get(approvalId.slice(4)) as {
        status: string;
      }
    ).status;

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(`/api/approvals/APR_${randomUUID()}`)).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      await saveDemoProfile(t);
      const a = await createDraftApproval(t);
      t.keys.close();
      expect((await get(a.approvalId)).status).toBe(423);
    });

    it("없는 승인은 404", async () => {
      const res = await get(`APR_${randomUUID()}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
      expect((await get("APR001")).status).toBe(404);
    });

    it("정의되지 않은 쿼리는 400", async () => {
      await saveDemoProfile(t);
      const a = await createDraftApproval(t);
      expect((await http().get(`/api/approvals/${a.approvalId}?x=1`).set(AUTH)).status).toBe(400);
    });
  });

  it("명세 예시와 같은 구조로 답한다 (문서 초안)", async () => {
    await saveDemoProfile(t);
    const created = await createDraftApproval(t);
    const res = await get(created.approvalId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      approvalId: created.approvalId,
      actionType: "DOCUMENT_DRAFT",
      status: "PENDING",
      purpose: "직무교육 참가자 정보 확인서 작성",
      summary: created.summary,
      frozenScope: {
        profileFields: [
          { profileFieldId: "NAME", revision: 1 },
          { profileFieldId: "PHONE", revision: 1 },
          { profileFieldId: "EMAIL", revision: 1 },
        ],
        templateId: "TPL_2",
        templateVersion: 2,
      },
      scopeHash: created.scopeHash,
      decidedAt: null,
      expiresAt: created.expiresAt,
      executions: [],
      invalidatedReason: null,
    });
  });

  it("만료 전·후 상태가 다르게 보이고 DB 값은 그대로다", async () => {
    await saveDemoProfile(t);
    const a = await createDraftApproval(t);
    t.clock.value += 1799;
    expect((await get(a.approvalId)).body.status).toBe("PENDING");
    t.clock.value += 1;
    expect((await get(a.approvalId)).body.status).toBe("EXPIRED");
    expect(statusInDb(a.approvalId)).toBe("PENDING");

    t.db.conn
      .prepare("UPDATE approvals SET status = 'APPROVED', decided_at = ? WHERE public_id = ?")
      .run(t.clock.now() - 10, a.approvalId.slice(4));
    const approved = (await get(a.approvalId)).body;
    expect(approved).toEqual(expect.objectContaining({ status: "EXPIRED", decidedAt: iso(t.clock.now() - 10) }));
    expect(statusInDb(a.approvalId)).toBe("APPROVED");
  });

  it("실행 뒤 COMPLETED와 operationId가 보인다", async () => {
    await saveDemoProfile(t);
    const a = await createDraftApproval(t);
    const operationId = randomUUID();
    const decided = t.clock.now() + 30;
    t.db.conn
      .prepare("UPDATE approvals SET status = 'COMPLETED', decided_at = ? WHERE public_id = ?")
      .run(decided, a.approvalId.slice(4));
    t.db.conn
      .prepare(
        `INSERT INTO operations(operation_id, approval_id, action_type, status, http_status, started_at, finished_at)
         VALUES (?, (SELECT id FROM approvals WHERE public_id = ?), 'DOCUMENT_DRAFT', 'SUCCEEDED', 201, ?, ?)`,
      )
      .run(operationId, a.approvalId.slice(4), decided + 30, decided + 31);
    t.clock.value += 3600;
    const res = await get(a.approvalId);
    expect(res.body).toEqual(
      expect.objectContaining({
        status: "COMPLETED",
        decidedAt: iso(decided),
        executions: [{ operationId, result: "SUCCEEDED", executedAt: iso(decided + 31) }],
      }),
    );
  });

  it("무효가 된 승인은 사유를 보여준다", async () => {
    await saveDemoProfile(t);
    const a = await createDraftApproval(t);
    t.db.conn
      .prepare(
        "UPDATE approvals SET status = 'INVALIDATED', invalidated_reason = 'PROFILE_FIELD_CHANGED' WHERE public_id = ?",
      )
      .run(a.approvalId.slice(4));
    t.clock.value += 3600;
    expect((await get(a.approvalId)).body).toEqual(
      expect.objectContaining({ status: "INVALIDATED", invalidatedReason: "PROFILE_FIELD_CHANGED" }),
    );
  });

  it("일정 승인은 후보·일정 버전을 frozenScope로 준다", async () => {
    const d = await demoCandidates(t);
    const create = await http()
      .post("/api/approvals")
      .set(AUTH)
      .send({
        actionType: "CALENDAR_CREATE",
        purpose: "직무교육 일정 등록",
        target: { candidates: [{ candidateId: d.event, revision: 1, allowConflict: false }] },
      });
    expect((await get(create.body.approvalId)).body.frozenScope).toEqual({
      candidates: [{ candidateId: d.event, revision: 1 }],
    });

    const eventId = insertEvent(t, {
      title: "개인 약속",
      start: utc("2026-12-05T15:00:00+09:00"),
      end: utc("2026-12-05T16:00:00+09:00"),
    });
    const remove = await http()
      .post("/api/approvals")
      .set(AUTH)
      .send({ actionType: "CALENDAR_DELETE", purpose: "약속 취소", target: { eventId, eventRevision: 1 } });
    expect((await get(remove.body.approvalId)).body).toEqual(
      expect.objectContaining({
        actionType: "CALENDAR_DELETE",
        frozenScope: { eventId, eventRevision: 1 },
        summary: remove.body.summary,
      }),
    );
  });

  it("암호문을 바꾸면 422", async () => {
    await saveDemoProfile(t);
    const a = await createDraftApproval(t);
    const row = t.db.conn
      .prepare("SELECT scope_ciphertext FROM approvals WHERE public_id = ?")
      .get(a.approvalId.slice(4)) as {
      scope_ciphertext: Buffer;
    };
    const tampered = Buffer.from(row.scope_ciphertext);
    tampered[tampered.length - 1] ^= 0xff;
    t.db.conn
      .prepare("UPDATE approvals SET scope_ciphertext = ? WHERE public_id = ?")
      .run(tampered, a.approvalId.slice(4));
    const res = await get(a.approvalId);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INTEGRITY_FAILED");
  });
});
