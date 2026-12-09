import { randomUUID } from "node:crypto";
import request from "supertest";
import { DEMO_MAIL, demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { alignClockToRealTime, approved, DRAFT_MAPPINGS, saveDemoProfile } from "./support/approvals.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TEMPLATE_ROWS, TemplateFixture } from "./support/templates.js";

const DEMO_SCOPE = { profileCategories: ["BASIC", "CONTACT"], documentTypes: ["ASSIGNMENT"] };

describe("D-04 초안 조회", () => {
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
    alignClockToRealTime(t);
    await saveDemoProfile(t);
  });
  afterEach(async () => {
    await t.close();
    fixture.remove();
  });

  const http = () => request(t.app.getHttpServer());
  const get = (draftId: string, query: Record<string, string> = {}) =>
    http().get(`/api/drafts/${draftId}`).query(query).set(AUTH);
  const frq = (key: string) =>
    `FRQ_${(t.db.conn.prepare("SELECT id FROM form_requirements WHERE template_id = ? AND target_key = ?").get(TEMPLATE_ROWS.participantV2, key) as { id: number }).id}`;

  /** 초안을 만든다. analysis를 주면 그 분석에 묶는다. */
  async function createDraft(
    analysisId?: string,
    mappings = DRAFT_MAPPINGS,
  ): Promise<{ draftId: string; approvalId: string }> {
    const approvalId = await approved(t, {
      actionType: "DOCUMENT_DRAFT",
      purpose: "직무교육 참가자 정보 확인서 작성",
      ...(analysisId ? { analysisId } : {}),
      target: { templateId: "TPL_2", fieldMappings: mappings, documentIds: [] },
    });
    const res = await http().post("/api/drafts").set(AUTH).send({ approvalId, operationId: randomUUID() });
    expect(res.status).toBe(201);
    return { draftId: res.body.draftId as string, approvalId };
  }

  async function analysisWithScope(): Promise<string> {
    const { analysisId } = await startAnalysis(t, `${DEMO_MAIL}\n\n${randomUUID()}`);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    const prepared = await http()
      .post(`/api/analyses/${analysisId}/preparation`)
      .set(AUTH)
      .send({ scope: DEMO_SCOPE, templateId: "TPL_2" });
    expect(prepared.status).toBe(200);
    return analysisId;
  }

  async function saveProfile(key: string, category: string, value: string): Promise<void> {
    const current = (await http().get("/api/profile/fields").query({ keys: key }).set(AUTH)).body.items[0];
    const res = await http()
      .put("/api/profile/fields")
      .set(AUTH)
      .send({
        items: [
          {
            fieldId: current.fieldId,
            key,
            label: null,
            category,
            value,
            validUntil: null,
            sourceDocumentId: null,
            revision: current.revision,
          },
        ],
      });
    expect(res.status).toBe(200);
  }

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(`/api/drafts/DRF_${randomUUID()}`)).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      const { draftId } = await createDraft();
      t.keys.close();
      expect((await get(draftId)).status).toBe(423);
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const { draftId } = await createDraft();
      expect((await get(draftId, { full: "1" })).status).toBe(400);
    });

    it("reveal이 true·false가 아니면 400", async () => {
      const { draftId } = await createDraft();
      expect((await get(draftId, { reveal: "yes" })).status).toBe(400);
    });

    it("없는 초안은 404, 형식이 다른 ID도 404", async () => {
      const res = await get(`DRF_${randomUUID()}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
      expect((await get("TPL_2")).status).toBe(404);
    });
  });

  it("명세 예시와 같은 구조로 답하고 reveal=false 응답에 원문이 없다", async () => {
    const { draftId, approvalId } = await createDraft();
    const res = await get(draftId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      draftId,
      analysisId: null,
      approvalId,
      templateId: "TPL_2",
      templateVersion: 2,
      status: "CREATED",
      fields: [
        {
          fieldKey: "participant_name",
          label: "참가자 이름",
          value: "김*비",
          masked: true,
          source: { profileFieldId: "NAME", revision: 1 },
        },
        {
          fieldKey: "participant_phone",
          label: "연락처",
          value: "010-****-0000",
          masked: true,
          source: { profileFieldId: "PHONE", revision: 1 },
        },
        {
          fieldKey: "participant_email",
          label: "이메일",
          value: "ro**@example.test",
          masked: true,
          source: { profileFieldId: "EMAIL", revision: 1 },
        },
      ],
      emptyFields: [{ fieldKey: "written_date", label: "작성일", reason: "NOT_IN_APPROVAL" }],
      missing: [],
      exports: [],
      createdAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("김로비");
    expect(text).not.toContain("010-0000-0000");
    expect(text).not.toContain("roby@example.test");
  });

  it("reveal=true면 원문을 준다", async () => {
    const { draftId } = await createDraft();
    const res = await get(draftId, { reveal: "true" });
    expect(res.body.fields.map((f: { value: string; masked: boolean }) => [f.value, f.masked])).toEqual([
      ["김로비", false],
      ["010-0000-0000", false],
      ["roby@example.test", false],
    ]);
  });

  it("개인정보를 바꾼 뒤에도 초안 값은 그대로다", async () => {
    const { draftId } = await createDraft();
    await saveProfile("PHONE", "CONTACT", "010-1111-2222");
    const res = await get(draftId, { reveal: "true" });
    expect(res.body.fields[1]).toEqual(
      expect.objectContaining({ value: "010-0000-0000", source: { profileFieldId: "PHONE", revision: 1 } }),
    );
  });

  it("승인에 없는 칸은 emptyFields에 있다", async () => {
    const { draftId } = await createDraft(undefined, DRAFT_MAPPINGS.slice(0, 1));
    const res = await get(draftId);
    expect(res.body.fields.map((f: { fieldKey: string }) => f.fieldKey)).toEqual(["participant_name"]);
    expect(res.body.emptyFields.map((f: { fieldKey: string }) => f.fieldKey)).toEqual([
      "participant_phone",
      "participant_email",
      "written_date",
    ]);
  });

  it("D-02 범위로 missing을 계산하고, 문서를 추가하면 다음 조회에서 사라진다", async () => {
    const analysisId = await analysisWithScope();
    const { draftId } = await createDraft(analysisId);
    const first = await get(draftId);
    expect(first.body.analysisId).toBe(analysisId);
    expect(first.body.missing).toEqual([
      { type: "ATTACHMENT", requirementId: frq("pre_assignment"), label: "사전 과제 파일", reason: "MISSING" },
    ]);

    const upload = await http()
      .post("/api/vault/documents")
      .set(AUTH)
      .attach("files", sampleFiles.pdf("roby assignment"), "assignment.pdf")
      .field(
        "metadata",
        JSON.stringify([
          { title: "김로비 사전 과제", docType: "ASSIGNMENT", issuedAt: null, expiresAt: null, tags: [] },
        ]),
      );
    expect(upload.status).toBe(201);
    expect((await get(draftId)).body.missing).toEqual([]);
  });

  it("초안에 값이 있는 입력 칸은 프로필에서 지워도 부족한 것으로 세지 않는다", async () => {
    const analysisId = await analysisWithScope();
    const { draftId } = await createDraft(analysisId, DRAFT_MAPPINGS.slice(0, 2));
    const profile = (await http().get("/api/profile/fields").query({ keys: "PHONE" }).set(AUTH)).body.items[0];
    const removed = await http()
      .delete(`/api/profile/fields/${profile.fieldId}`)
      .query({ revision: profile.revision })
      .set(AUTH);
    expect([200, 204]).toContain(removed.status);
    const emailProfile = (await http().get("/api/profile/fields").query({ keys: "EMAIL" }).set(AUTH)).body.items[0];
    await http()
      .delete(`/api/profile/fields/${emailProfile.fieldId}`)
      .query({ revision: emailProfile.revision })
      .set(AUTH);

    const res = await get(draftId);
    expect(res.body.missing).toEqual([
      { type: "INPUT", requirementId: frq("participant_email"), label: "이메일", reason: "MISSING" },
      { type: "ATTACHMENT", requirementId: frq("pre_assignment"), label: "사전 과제 파일", reason: "MISSING" },
    ]);
  });

  it("D-02 범위를 정한 적이 없으면 초안에 쓴 항목만 비교해 missing이 비어 있다", async () => {
    const { draftId } = await createDraft();
    expect((await get(draftId)).body.missing).toEqual([]);
  });

  it("내보내기 이력의 파일 이름을 복호화해 최신순으로 준다", async () => {
    const { draftId } = await createDraft();
    const { FieldCrypto } = await import("../src/core/field-crypto.js");
    const { draftExportNameAad } = await import("../src/document/draft.repository.js");
    const crypto = t.app.get(FieldCrypto);
    const uuid = draftId.slice(4);
    const row = (t.db.conn.prepare("SELECT id FROM form_drafts WHERE public_id = ?").get(uuid) as { id: number }).id;
    const insert = t.db.conn.prepare(
      "INSERT INTO draft_exports(draft_id, file_name_ciphertext, exported_at) VALUES (?, ?, ?)",
    );
    insert.run(row, crypto.seal("참가자정보_v1.docx", draftExportNameAad(uuid)), 1_800_000_000);
    insert.run(row, crypto.seal("참가자정보_v2.docx", draftExportNameAad(uuid)), 1_800_000_100);
    const res = await get(draftId);
    expect(res.body.exports).toEqual([
      { fileName: "참가자정보_v2.docx", exportedAt: "2027-01-15T08:01:40Z" },
      { fileName: "참가자정보_v1.docx", exportedAt: "2027-01-15T08:00:00Z" },
    ]);
  });

  it("입력 암호문을 바꾸면 422", async () => {
    const a = await createDraft();
    const b = await createDraft();
    const blob = t.db.conn
      .prepare("SELECT input_ciphertext FROM form_drafts WHERE public_id = ?")
      .get(b.draftId.slice(4)) as { input_ciphertext: Buffer };
    t.db.conn
      .prepare("UPDATE form_drafts SET input_ciphertext = ? WHERE public_id = ?")
      .run(blob.input_ciphertext, a.draftId.slice(4));
    const res = await get(a.draftId);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INTEGRITY_FAILED");
  });
});
