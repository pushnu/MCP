import { createHash, randomUUID } from "node:crypto";
import request from "supertest";
import { canonicalJson } from "../src/analysis/canonical-json.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { demoAiResult } from "./support/analysis.js";
import { insertEvent, utc } from "./support/calendar.js";
import { demoCandidates } from "./support/candidates.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TemplateFixture } from "./support/templates.js";

const URL = "/api/approvals";
const at = (day: string, hm: string) => utc(`2026-12-${day}T${hm}:00+09:00`);
const MAPPINGS = [
  { fieldKey: "participant_name", profileFieldId: "NAME" },
  { fieldKey: "participant_phone", profileFieldId: "PHONE" },
  { fieldKey: "participant_email", profileFieldId: "EMAIL" },
];

describe("E-01 승인 요청 만들기", () => {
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
  const create = (body: object) => http().post(URL).set(AUTH).send(body);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const draft = (target: object = {}) => ({
    actionType: "DOCUMENT_DRAFT",
    purpose: "직무교육 참가자 정보 확인서 작성",
    target: { templateId: "TPL_2", fieldMappings: MAPPINGS, documentIds: [], ...target },
  });
  const resources = (approvalId: string) =>
    t.db.conn
      .prepare(
        `SELECT r.resource_type AS type, r.resource_id AS id, r.resource_revision AS revision
           FROM approval_resources r JOIN approvals a ON a.id = r.approval_id
          WHERE a.public_id = ? ORDER BY r.resource_type, r.resource_id`,
      )
      .all(approvalId.slice(4));
  const approvalRow = (approvalId: string) =>
    t.db.conn.prepare("SELECT * FROM approvals WHERE public_id = ?").get(approvalId.slice(4)) as {
      status: string;
      scope_ciphertext: Buffer;
      scope_hash: string;
      expires_at: number;
      analysis_id: number | null;
    };

  async function saveProfile(): Promise<void> {
    const values: [string, string, string][] = [
      ["NAME", "BASIC", "김로비"],
      ["PHONE", "CONTACT", "010-0000-0000"],
      ["EMAIL", "CONTACT", "roby@example.test"],
    ];
    const items = values.map(([key, category, value]) => ({
      fieldId: null,
      key,
      label: null,
      category,
      value,
      validUntil: null,
      sourceDocumentId: null,
      revision: null,
    }));
    expect((await http().put("/api/profile/fields").set(AUTH).send({ items })).status).toBe(200);
  }

  async function uploadDocument(): Promise<string> {
    const res = await http()
      .post("/api/vault/documents")
      .set(AUTH)
      .attach("files", sampleFiles.pdf(`roby ${randomUUID()}`), "doc.pdf")
      .field(
        "metadata",
        JSON.stringify([{ title: "사전 과제", docType: "ASSIGNMENT", issuedAt: null, expiresAt: null, tags: [] }]),
      );
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().post(URL).send(draft())).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await create(draft())).status).toBe(423);
    });

    it.each([
      ["화면이 보낸 summary", { ...draft(), summary: { usedFields: [] } }],
      ["허용하지 않은 actionType", { ...draft(), actionType: "MAIL_SEND" }],
      ["purpose 없음", { actionType: "DOCUMENT_DRAFT", target: draft().target }],
      ["201자 purpose", { ...draft(), purpose: "가".repeat(201) }],
      ["target이 배열", { ...draft(), target: [] }],
    ])("%s는 400", async (_name, body) => {
      await saveProfile();
      const res = await create(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      await saveProfile();
      expect((await http().post(`${URL}?x=1`).set(AUTH).send(draft())).status).toBe(400);
    });
  });

  describe("DOCUMENT_DRAFT", () => {
    it("명세 예시와 같은 구조로 답하고, 요약은 저장된 자료로 만든다", async () => {
      await saveProfile();
      const profileRevision = (
        t.db.conn.prepare("SELECT value FROM app_counters WHERE name = 'profile'").get() as { value: number }
      ).value;
      const res = await create(draft());
      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        approvalId: expect.stringMatching(/^APR_[0-9a-f-]{36}$/),
        status: "PENDING",
        actionType: "DOCUMENT_DRAFT",
        purpose: "직무교육 참가자 정보 확인서 작성",
        summary: {
          usedFields: ["이름", "연락처", "이메일"],
          resources: [`개인정보 프로필 v${profileRevision}`, "참가자 정보 확인서 양식 v2"],
          output: "보관함 안 초안 (암호화)",
          externalTransfer: "없음",
          calendarChanges: null,
        },
        scopeHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        expiresAt: iso(t.clock.now() + 1800),
        createdAt: iso(t.clock.now()),
      });
    });

    it("고정한 항목·버전이 실제 DB와 같고, 범위는 암호화해 저장한다", async () => {
      await saveProfile();
      const doc = await uploadDocument();
      const res = await create(draft({ documentIds: [doc] }));
      expect(res.status).toBe(201);
      expect(res.body.summary.resources).toContain("사전 과제 v1");
      expect(resources(res.body.approvalId)).toEqual([
        { type: "DOCUMENT", id: doc, revision: 1 },
        { type: "PROFILE_FIELD", id: "EMAIL", revision: 1 },
        { type: "PROFILE_FIELD", id: "NAME", revision: 1 },
        { type: "PROFILE_FIELD", id: "PHONE", revision: 1 },
        { type: "TEMPLATE", id: "TPL_2", revision: 2 },
      ]);
      const row = approvalRow(res.body.approvalId);
      expect(row).toEqual(expect.objectContaining({ status: "PENDING", expires_at: t.clock.now() + 1800 }));
      expect(row.scope_ciphertext.toString("utf8")).not.toContain("NAME");
      expect(row.scope_ciphertext.toString("utf8")).not.toContain("이름");
      const scope = t.app
        .get(FieldCrypto)
        .openJson<object>(row.scope_ciphertext, `approvals|${res.body.approvalId.slice(4)}|1|scope`);
      const hash = createHash("sha256")
        .update(canonicalJson({ approvalId: res.body.approvalId, ...scope }))
        .digest("hex");
      expect(res.body.scopeHash).toBe(`sha256:${hash}`);
      expect(row.scope_hash).toBe(res.body.scopeHash);
    });

    it("감사 기록 APPROVAL_CREATED를 남긴다", async () => {
      await saveProfile();
      const res = await create(draft());
      const logs = (await http().get("/api/audit-logs").set(AUTH)).body.items as {
        action: string;
        result: string;
        approvalId: string | null;
      }[];
      expect(logs).toEqual([
        expect.objectContaining({ action: "APPROVAL_CREATED", result: "SUCCEEDED", approvalId: res.body.approvalId }),
      ]);
    });

    it("분석 ID를 주면 함께 저장하고, 없는 분석이면 404", async () => {
      await saveProfile();
      const d = await demoCandidates(t);
      const res = await create({ ...draft(), analysisId: d.analysisId });
      expect(res.status).toBe(201);
      expect(approvalRow(res.body.approvalId).analysis_id).not.toBeNull();
      expect((await create({ ...draft(), analysisId: `ANL_${randomUUID()}` })).status).toBe(404);
    });

    it.each([
      ["다른 동작의 필드", { candidates: [] }],
      ["빈 fieldMappings", { fieldMappings: [] }],
      ["양식에 없는 칸", { fieldMappings: [{ fieldKey: "nickname", profileFieldId: "NAME" }] }],
      [
        "같은 칸 두 번",
        {
          fieldMappings: [
            { fieldKey: "participant_name", profileFieldId: "NAME" },
            { fieldKey: "participant_name", profileFieldId: "NAME" },
          ],
        },
      ],
      ["칸의 항목과 다른 개인정보", { fieldMappings: [{ fieldKey: "participant_name", profileFieldId: "PHONE" }] }],
      ["양식 칸이 아닌 첨부", { fieldMappings: [{ fieldKey: "pre_assignment", profileFieldId: "NAME" }] }],
    ])("%s는 400", async (_name, target) => {
      await saveProfile();
      const res = await create(draft(target));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it.each([
      ["없는 양식", { templateId: "TPL_99" }],
      ["저장하지 않은 개인정보", { fieldMappings: [{ fieldKey: "participant_email", profileFieldId: "EMAIL" }] }],
      ["없는 문서", { documentIds: [`DOC_${randomUUID()}`] }],
    ])("%s는 404", async (_name, target) => {
      await saveProfile();
      t.db.conn.prepare("DELETE FROM personal_fields WHERE field_code = 'EMAIL'").run();
      const res = await create(draft(target));
      expect(res.status).toBe(404);
    });
  });

  describe("CALENDAR_CREATE", () => {
    const calendarCreate = (candidates: object[]) => ({
      actionType: "CALENDAR_CREATE",
      purpose: "직무교육 일정 등록",
      target: { candidates },
    });

    it("일정 변경 내용과 충돌 안내를 요약에 넣는다", async () => {
      const d = await demoCandidates(t);
      insertEvent(t, { title: "개인 약속", start: at("05", "15:00"), end: at("05", "16:00") });
      const res = await create({
        ...calendarCreate([
          { candidateId: d.deadline, revision: 1, allowConflict: false },
          { candidateId: d.event, revision: 1, allowConflict: true },
        ]),
        analysisId: d.analysisId,
      });
      expect(res.status).toBe(201);
      expect(res.body.summary).toEqual({
        usedFields: [],
        resources: ["일정 후보 '직무교육 서류 제출 마감' v1", "일정 후보 '직무교육' v1"],
        output: "로컬 캘린더",
        externalTransfer: "없음",
        calendarChanges: [
          {
            candidateId: d.deadline,
            eventId: null,
            before: null,
            after: {
              title: "직무교육 서류 제출 마감",
              kind: "DEADLINE",
              start: "2026-12-04T18:00:00+09:00",
              end: null,
              allDay: false,
              timeZone: "Asia/Seoul",
              location: null,
            },
            conflictNote: null,
          },
          {
            candidateId: d.event,
            eventId: null,
            before: null,
            after: {
              title: "직무교육",
              kind: "EVENT",
              start: "2026-12-05T14:00:00+09:00",
              end: "2026-12-05T17:00:00+09:00",
              allDay: false,
              timeZone: "Asia/Seoul",
              location: null,
            },
            conflictNote: "'개인 약속' 일정과 60분 겹칩니다. (충돌 허용)",
          },
        ],
      });
      const fixed = resources(res.body.approvalId);
      expect(fixed).toHaveLength(2);
      expect(fixed).toEqual(
        expect.arrayContaining([
          { type: "CANDIDATE", id: d.deadline, revision: 1 },
          { type: "CANDIDATE", id: d.event, revision: 1 },
        ]),
      );
    });

    it("같은 승인 안의 다른 후보와의 충돌도 안내한다", async () => {
      const a = await demoCandidates(t);
      const b = await demoCandidates(t);
      const res = await create(
        calendarCreate([
          { candidateId: a.event, revision: 1, allowConflict: false },
          { candidateId: b.event, revision: 1, allowConflict: false },
        ]),
      );
      expect(res.body.summary.calendarChanges.map((c: { conflictNote: string }) => c.conflictNote)).toEqual([
        "'직무교육' 후보와 180분 겹칩니다.",
        "'직무교육' 후보와 180분 겹칩니다.",
      ]);
    });

    it("확인이 필요한 후보는 승인 요청을 만들 수 없다", async () => {
      const d = await demoCandidates(t);
      t.db.conn
        .prepare(`UPDATE event_candidates SET confirmation_reasons = '["EVIDENCE_WEAK"]' WHERE public_id = ?`)
        .run(d.event.slice(4));
      const res = await create(calendarCreate([{ candidateId: d.event, revision: 1, allowConflict: false }]));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("제외된 후보와 변경 안내(UPDATE) 후보는 400", async () => {
      const d = await demoCandidates(t);
      await http().patch(`/api/event-candidates/${d.event}`).set(AUTH).send({ revision: 1, status: "EXCLUDED" });
      expect((await create(calendarCreate([{ candidateId: d.event, revision: 2, allowConflict: false }]))).status).toBe(
        400,
      );
      const target = insertEvent(t, { title: "마감", start: at("04", "18:00"), end: at("04", "18:01") });
      t.db.conn
        .prepare(
          `UPDATE event_candidates SET change_type = 'UPDATE', base_event_revision = 1,
                  target_event_id = (SELECT id FROM calendar_events WHERE public_id = ?) WHERE public_id = ?`,
        )
        .run(target.slice(4), d.deadline.slice(4));
      expect(
        (await create(calendarCreate([{ candidateId: d.deadline, revision: 1, allowConflict: false }]))).status,
      ).toBe(400);
    });

    it("후보 버전이 다르면 409 STALE_REVISION, 없는 후보는 404", async () => {
      const d = await demoCandidates(t);
      const stale = await create(calendarCreate([{ candidateId: d.event, revision: 2, allowConflict: false }]));
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe("STALE_REVISION");
      const missing = await create(
        calendarCreate([{ candidateId: `CND_${randomUUID()}`, revision: 1, allowConflict: false }]),
      );
      expect(missing.status).toBe(404);
    });

    it.each([
      ["빈 목록", { candidates: [] }],
      ["다른 동작의 필드", { candidates: [], templateId: "TPL_2" }],
      ["allowConflict 없음", { candidates: [{ candidateId: "CND_a", revision: 1 }] }],
    ])("%s는 400", async (_name, target) => {
      const res = await create({ actionType: "CALENDAR_CREATE", purpose: "등록", target });
      expect(res.status).toBe(400);
    });

    it("같은 후보를 두 번 넣으면 400", async () => {
      const d = await demoCandidates(t);
      const ref = { candidateId: d.event, revision: 1, allowConflict: false };
      expect((await create(calendarCreate([ref, ref]))).status).toBe(400);
    });
  });

  describe("CALENDAR_UPDATE·DELETE", () => {
    const personal = () => insertEvent(t, { title: "개인 약속", start: at("05", "15:00"), end: at("05", "16:00") });
    const before = {
      title: "개인 약속",
      kind: "EVENT",
      start: "2026-12-05T15:00:00+09:00",
      end: "2026-12-05T16:00:00+09:00",
      allDay: false,
      timeZone: "Asia/Seoul",
      location: null,
    };
    const asUpdateCandidate = (candidateId: string, eventId: string, changeType = "UPDATE") =>
      t.db.conn
        .prepare(
          `UPDATE event_candidates SET change_type = ?, base_event_revision = 1,
                  target_event_id = (SELECT id FROM calendar_events WHERE public_id = ?) WHERE public_id = ?`,
        )
        .run(changeType, eventId.slice(4), candidateId.slice(4));

    it("UPDATE: 바꿀 값으로 before·after를 만들고 일정 버전을 고정한다", async () => {
      const eventId = personal();
      const res = await create({
        actionType: "CALENDAR_UPDATE",
        purpose: "약속 시간 변경",
        target: {
          eventId,
          eventRevision: 1,
          changes: { start: "2026-12-05T18:00:00+09:00", end: "2026-12-05T19:00:00+09:00" },
        },
      });
      expect(res.status).toBe(201);
      expect(res.body.summary).toEqual({
        usedFields: [],
        resources: ["일정 '개인 약속' v1"],
        output: "로컬 캘린더",
        externalTransfer: "없음",
        calendarChanges: [
          {
            candidateId: null,
            eventId,
            before,
            after: { ...before, start: "2026-12-05T18:00:00+09:00", end: "2026-12-05T19:00:00+09:00" },
            conflictNote: null,
          },
        ],
      });
      expect(resources(res.body.approvalId)).toEqual([{ type: "EVENT", id: eventId, revision: 1 }]);
    });

    it("UPDATE: 바뀐 시간이 다른 일정과 겹치면 안내한다", async () => {
      const eventId = personal();
      insertEvent(t, { title: "저녁 약속", start: at("05", "18:00"), end: at("05", "20:00") });
      const res = await create({
        actionType: "CALENDAR_UPDATE",
        purpose: "약속 시간 변경",
        target: {
          eventId,
          eventRevision: 1,
          changes: { start: "2026-12-05T19:00:00+09:00", end: "2026-12-05T21:00:00+09:00" },
          allowConflict: false,
        },
      });
      expect(res.body.summary.calendarChanges[0].conflictNote).toBe("'저녁 약속' 일정과 60분 겹칩니다.");
    });

    it("UPDATE: 변경 안내 후보에서 온 값으로 만들고 후보 버전도 고정한다", async () => {
      const d = await demoCandidates(t);
      const eventId = personal();
      asUpdateCandidate(d.event, eventId);
      const res = await create({
        actionType: "CALENDAR_UPDATE",
        purpose: "변경 안내 반영",
        target: { eventId, eventRevision: 1, fromCandidateId: d.event, candidateRevision: 1 },
      });
      expect(res.status).toBe(201);
      expect(res.body.summary.calendarChanges[0]).toEqual(
        expect.objectContaining({
          candidateId: d.event,
          eventId,
          after: expect.objectContaining({ title: "직무교육", start: "2026-12-05T14:00:00+09:00" }),
        }),
      );
      expect(resources(res.body.approvalId)).toEqual([
        { type: "CANDIDATE", id: d.event, revision: 1 },
        { type: "EVENT", id: eventId, revision: 1 },
      ]);
    });

    it.each([
      [
        "changes와 fromCandidateId를 함께",
        (e: string, c: string) => ({
          changes: { title: "새 이름" },
          fromCandidateId: c,
          candidateRevision: 1,
          eventId: e,
        }),
      ],
      ["changes도 fromCandidateId도 없음", (e: string) => ({ eventId: e })],
      ["빈 changes", (e: string) => ({ eventId: e, changes: {} })],
      ["바뀐 값이 없는 changes", (e: string) => ({ eventId: e, changes: { title: "개인 약속" } })],
      ["end <= start", (e: string) => ({ eventId: e, changes: { end: "2026-12-05T14:00:00+09:00" } })],
      ["candidateRevision 없는 fromCandidateId", (e: string, c: string) => ({ eventId: e, fromCandidateId: c })],
      ["다른 동작의 필드", (e: string) => ({ eventId: e, changes: { title: "새 이름" }, candidates: [] })],
    ])("UPDATE: %s는 400", async (_name, build) => {
      const d = await demoCandidates(t);
      const eventId = personal();
      asUpdateCandidate(d.event, eventId);
      const res = await create({
        actionType: "CALENDAR_UPDATE",
        purpose: "변경",
        target: { eventRevision: 1, ...build(eventId, d.event) },
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("UPDATE: 대상이 다르거나 종류가 다른 후보는 400, 버전이 다르면 409", async () => {
      const d = await demoCandidates(t);
      const eventId = personal();
      const other = insertEvent(t, { title: "다른 일정", start: at("07", "10:00"), end: at("07", "11:00") });
      const body = (candidateId: string, candidateRevision = 1, eventRevision = 1) => ({
        actionType: "CALENDAR_UPDATE",
        purpose: "변경",
        target: { eventId, eventRevision, fromCandidateId: candidateId, candidateRevision },
      });
      expect((await create(body(d.event))).status).toBe(400); // CREATE 후보
      asUpdateCandidate(d.event, other);
      expect((await create(body(d.event))).status).toBe(400); // 다른 일정 대상
      asUpdateCandidate(d.event, eventId);
      const stale = await create(body(d.event, 2));
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe("STALE_REVISION");
      expect((await create(body(d.event, 1, 2))).status).toBe(409);
    });

    it("UPDATE·DELETE: 없거나 지운 일정은 404", async () => {
      const removed = insertEvent(t, {
        title: "지운 일정",
        start: at("05", "15:00"),
        end: at("05", "16:00"),
        deletedAt: t.clock.now(),
      });
      for (const eventId of [`EVT_${randomUUID()}`, removed]) {
        const res = await create({
          actionType: "CALENDAR_DELETE",
          purpose: "삭제",
          target: { eventId, eventRevision: 1 },
        });
        expect(res.status).toBe(404);
      }
    });

    it("DELETE: before만 있고 targetId로 일정을 고정한다", async () => {
      const eventId = personal();
      const res = await create({
        actionType: "CALENDAR_DELETE",
        purpose: "약속 취소",
        target: { eventId, eventRevision: 1 },
      });
      expect(res.status).toBe(201);
      expect(res.body.summary.calendarChanges).toEqual([
        { candidateId: null, eventId, before, after: null, conflictNote: null },
      ]);
      const row = approvalRow(res.body.approvalId);
      const scope = t.app
        .get(FieldCrypto)
        .openJson<{ targetId: string }>(row.scope_ciphertext, `approvals|${res.body.approvalId.slice(4)}|1|scope`);
      expect(scope.targetId).toBe(eventId);
    });

    it("DELETE: 취소 안내 후보는 CANCEL이어야 한다", async () => {
      const d = await demoCandidates(t);
      const eventId = personal();
      asUpdateCandidate(d.event, eventId, "UPDATE");
      const body = {
        actionType: "CALENDAR_DELETE",
        purpose: "취소 안내 반영",
        target: { eventId, eventRevision: 1, fromCandidateId: d.event, candidateRevision: 1 },
      };
      expect((await create(body)).status).toBe(400);
      asUpdateCandidate(d.event, eventId, "CANCEL");
      expect((await create(body)).status).toBe(201);
    });

    it("DELETE에 changes를 보내면 400", async () => {
      const eventId = personal();
      const res = await create({
        actionType: "CALENDAR_DELETE",
        purpose: "삭제",
        target: { eventId, eventRevision: 1, changes: { title: "x" } },
      });
      expect(res.status).toBe(400);
    });
  });

  it("고정한 자료가 바뀌면 승인이 INVALIDATED", async () => {
    await saveProfile();
    const res = await create(draft());
    const items = [
      {
        fieldId: "NAME",
        key: "NAME",
        label: null,
        category: "BASIC",
        value: "김로비2",
        validUntil: null,
        sourceDocumentId: null,
        revision: 1,
      },
    ];
    const saved = await http().put("/api/profile/fields").set(AUTH).send({ items });
    expect(saved.body.invalidatedApprovals).toEqual([res.body.approvalId]);
    expect(approvalRow(res.body.approvalId).status).toBe("INVALIDATED");
  });
});
