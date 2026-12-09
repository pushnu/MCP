import { randomUUID } from "node:crypto";
import request from "supertest";
import { addDays, localDate } from "../src/calendar/time.js";
import { ApiError } from "../src/common/api-error.js";
import type { Db } from "../src/core/db.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { PreparationService } from "../src/document/preparation.service.js";
import { DEMO_MAIL, demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TEMPLATE_ROWS, TemplateFixture } from "./support/templates.js";

/** D-02 날짜 판정 시험용 양식 (TPL_4). 선택 항목과 발급일 조건을 가진다. */
const CERT = 4;
function seedCertTemplate(db: Db): void {
  db.conn
    .prepare("INSERT INTO form_templates(id, code, version, title) VALUES (?, 'CERT_SUBMIT', 1, '재직 증명 제출')")
    .run(CERT);
  const req = db.conn.prepare(
    `INSERT INTO form_requirements(template_id, target_key, field_code, document_type_code, is_required, max_issue_age_days)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  req.run(CERT, "applicant_name", "NAME", null, 1, null);
  req.run(CERT, "applicant_address", "ADDRESS", null, 0, null);
  req.run(CERT, "id_card", null, "ID_CARD", 1, null);
  req.run(CERT, "certificate", null, "CERTIFICATE", 1, 90);
  req.run(CERT, "photo", null, "PHOTO", 0, null);
}

const DEMO_SCOPE = { profileCategories: ["BASIC", "CONTACT"], documentTypes: ["ASSIGNMENT"] };
const CERT_SCOPE = { profileCategories: ["BASIC", "CONTACT"], documentTypes: ["ID_CARD", "CERTIFICATE", "PHOTO"] };

describe("D-02 준비 상태 확인 (누락 안내)", () => {
  let t: TestApp;
  let fixture: TemplateFixture;
  let ai: FakeAnalysisProvider;
  let docSeq = 0;

  beforeEach(async () => {
    fixture = new TemplateFixture();
    fixture.write("CERT_SUBMIT", [1], {});
    ai = new FakeAnalysisProvider();
    ai.analyze.mockResolvedValue(demoAiResult());
    t = await createTestApp({
      imports: [fakeAiModule(ai)],
      overrides: [fixture.override()],
      seed: (db) => {
        seedTemplates(db);
        seedCertTemplate(db);
      },
    });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
    fixture.remove();
  });

  const http = () => request(t.app.getHttpServer());
  const today = () => localDate(t.clock.now());
  const prepare = (analysisId: string, body: object = { scope: DEMO_SCOPE }) =>
    http().post(`/api/analyses/${analysisId}/preparation`).set(AUTH).send(body);
  const frq = (templateRow: number, key: string) =>
    `FRQ_${(t.db.conn.prepare("SELECT id FROM form_requirements WHERE template_id = ? AND target_key = ?").get(templateRow, key) as { id: number }).id}`;
  const count = (table: string) => (t.db.conn.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  const openNotifications = () =>
    t.db.conn.prepare("SELECT type, dedupe_key FROM notifications WHERE resolved_at IS NULL ORDER BY id").all() as {
      type: string;
      dedupe_key: string;
    }[];

  async function analysis(result: object = demoAiResult()): Promise<string> {
    ai.analyze.mockResolvedValue(result);
    const { analysisId } = await startAnalysis(t, `${DEMO_MAIL}\n\n${randomUUID()}`);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    return analysisId;
  }

  async function saveProfile(values: Record<string, [string, string]> = {}): Promise<void> {
    const all: Record<string, [string, string]> = {
      NAME: ["BASIC", "김로비"],
      PHONE: ["CONTACT", "010-1234-5678"],
      EMAIL: ["CONTACT", "roby@example.com"],
      ...values,
    };
    const items = Object.entries(all).map(([key, [category, value]]) => ({
      fieldId: null,
      key,
      label: null,
      category,
      value,
      validUntil: null,
      sourceDocumentId: null,
      revision: null,
    }));
    const res = await http().put("/api/profile/fields").set(AUTH).send({ items });
    expect(res.status).toBe(200);
  }

  /** 문서를 등록하고 날짜는 SQL로 바꾼다 (미래 발급일처럼 등록 API가 받지 않는 값도 만들기 위해). */
  async function uploadDocument(
    docType: string,
    dates: { issuedOn?: string | null; expiresOn?: string | null } = {},
  ): Promise<string> {
    const res = await http()
      .post("/api/vault/documents")
      .set(AUTH)
      .attach("files", sampleFiles.pdf(`roby ${docType} ${++docSeq}`), "doc.pdf")
      .field(
        "metadata",
        JSON.stringify([{ title: "김로비 서류", docType, issuedAt: null, expiresAt: null, tags: [] }]),
      );
    expect(res.status).toBe(201);
    const id = res.body.results[0].documentId as string;
    t.db.conn
      .prepare("UPDATE documents SET issued_on = ?, expires_on = ? WHERE public_id = ?")
      .run(dates.issuedOn ?? null, dates.expiresOn ?? null, id.slice(4));
    return id;
  }

  const attachment = (body: { attachments: { items: { requirementId: string }[] } }, requirementId: string) =>
    body.attachments.items.find((i) => i.requirementId === requirementId) as Record<string, unknown>;

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      const res = await http().post("/api/analyses/ANL_x/preparation").send({ scope: DEMO_SCOPE });
      expect(res.status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      const id = await analysis();
      t.keys.close();
      const res = await prepare(id);
      expect(res.status).toBe(423);
      expect(res.body.error.code).toBe("VAULT_LOCKED");
    });

    it.each([
      ["정의되지 않은 본문 필드", { scope: DEMO_SCOPE, extra: 1 }],
      ["scope 없음", {}],
      ["scope 안의 정의되지 않은 필드", { scope: { ...DEMO_SCOPE, keys: [] } }],
      ["허용하지 않은 분류", { scope: { profileCategories: ["FORM"], documentTypes: [] } }],
      ["허용하지 않은 문서 종류", { scope: { profileCategories: [], documentTypes: ["TEMPLATE_FORM"] } }],
      ["중복 분류", { scope: { profileCategories: ["BASIC", "BASIC"], documentTypes: [] } }],
      ["notify가 불리언이 아님", { scope: DEMO_SCOPE, notify: "yes" }],
    ])("%s는 400", async (_name, body) => {
      const id = await analysis();
      const res = await prepare(id, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const id = await analysis();
      const res = await http().post(`/api/analyses/${id}/preparation?x=1`).set(AUTH).send({ scope: DEMO_SCOPE });
      expect(res.status).toBe(400);
    });

    it("없는 분석·없는 양식은 404", async () => {
      expect((await prepare(`ANL_${randomUUID()}`)).status).toBe(404);
      const id = await analysis();
      expect((await prepare(id, { scope: DEMO_SCOPE, templateId: "TPL_999" })).status).toBe(404);
      expect((await prepare(id, { scope: DEMO_SCOPE, templateId: "DOC_1" })).status).toBe(404);
    });

    it("분석이 끝나지 않았거나 실패했으면 409", async () => {
      const id = await analysis();
      t.db.conn
        .prepare(
          "UPDATE analyses SET status = 'FAILED', error_code = 'AI_PROVIDER_ERROR', result_ciphertext = NULL WHERE public_id = ?",
        )
        .run(id.slice(4));
      const res = await prepare(id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("ANALYSIS_NOT_COMPLETED");
    });
  });

  it("시연 자료: inputInfo READY(3/0), attachments NOT_READY(0/1), TO_BE_DRAFTED, overall NOT_READY", async () => {
    await saveProfile();
    const id = await analysis();
    const detail = await http().get(`/api/analyses/${id}`).set(AUTH);
    const formReq = (detail.body.documentRequirements as { requirementId: string; templateId: string | null }[]).find(
      (r) => r.templateId === "TPL_2",
    )!;
    const v2 = TEMPLATE_ROWS.participantV2;
    const inputs = ["participant_name", "participant_phone", "participant_email"].map((k) => frq(v2, k));

    const res = await prepare(id, { scope: DEMO_SCOPE, notify: true, templateId: "TPL_2" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      checkId: expect.stringMatching(/^PRP_[0-9a-f-]{36}$/),
      analysisId: id,
      overall: "NOT_READY",
      inputInfo: {
        status: "READY",
        readyCount: 3,
        missingCount: 0,
        items: [
          {
            requirementId: inputs[0],
            key: "NAME",
            label: "참가자 이름",
            required: true,
            status: "READY",
            profileFieldId: "NAME",
            maskedValue: "김*비",
            usedInFormIds: ["TPL_2"],
          },
          {
            requirementId: inputs[1],
            key: "PHONE",
            label: "연락처",
            required: true,
            status: "READY",
            profileFieldId: "PHONE",
            maskedValue: "010-****-5678",
            usedInFormIds: ["TPL_2"],
          },
          {
            requirementId: inputs[2],
            key: "EMAIL",
            label: "이메일",
            required: true,
            status: "READY",
            profileFieldId: "EMAIL",
            maskedValue: "ro**@example.com",
            usedInFormIds: ["TPL_2"],
          },
        ],
      },
      attachments: {
        status: "NOT_READY",
        readyCount: 0,
        missingCount: 1,
        items: [
          {
            requirementId: frq(v2, "pre_assignment"),
            name: "사전 과제 파일",
            docType: "ASSIGNMENT",
            required: true,
            status: "MISSING",
            documentId: null,
            documentVersion: null,
            expiresAt: null,
            issuedAt: null,
            maxIssueAgeDays: null,
          },
        ],
      },
      forms: [
        {
          requirementId: formReq.requirementId,
          name: "참가자 정보 확인서",
          templateId: "TPL_2",
          status: "TO_BE_DRAFTED",
          draftId: null,
          inputRequirementIds: inputs,
        },
      ],
      notifications: [
        {
          notificationId: expect.stringMatching(/^NTF_/),
          type: "MISSING_ATTACHMENT",
          title: "첨부할 사전 과제 파일이 보관함에 없습니다",
        },
      ],
      checkedAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
    // 분석이 찾은 양식을 기본으로 쓴다.
    const byDefault = await prepare(id, { scope: DEMO_SCOPE });
    expect(byDefault.body.forms[0].templateId).toBe("TPL_2");
    expect(byDefault.body.notifications).toEqual([]);
  });

  it("알림은 target과 함께 저장되고, 저장된 scope는 preparation_checks에 남는다", async () => {
    const id = await analysis();
    await prepare(id);
    const list = await http().get("/api/notifications").set(AUTH);
    const types = (list.body.items as { type: string; target: object }[]).map((i) => [i.type, i.target]);
    expect(types).toEqual(
      expect.arrayContaining([
        ["MISSING_ATTACHMENT", { type: "DOCUMENT_UPLOAD", id: "ASSIGNMENT", analysisId: id }],
        ["MISSING_INFO", { type: "PROFILE", id: "NAME", analysisId: id }],
      ]),
    );
    const row = t.db.conn.prepare("SELECT template_id, scope_json, notify FROM preparation_checks").get() as {
      template_id: number;
      scope_json: string;
      notify: number;
    };
    expect(row.template_id).toBe(TEMPLATE_ROWS.participantV2);
    expect(JSON.parse(row.scope_json)).toEqual(DEMO_SCOPE);
    expect(row.notify).toBe(1);
  });

  it("notify=false면 알림을 만들지 않는다", async () => {
    const id = await analysis();
    const res = await prepare(id, { scope: DEMO_SCOPE, notify: false });
    expect(res.body.notifications).toEqual([]);
    expect(count("notifications")).toBe(0);
  });

  describe("첨부 날짜 판정", () => {
    let profileSaved = false;
    beforeEach(() => {
      profileSaved = false;
    });
    async function check(): Promise<Record<string, Record<string, unknown>>> {
      if (!profileSaved) await saveProfile();
      profileSaved = true;
      const id = await analysis();
      const res = await prepare(id, { scope: CERT_SCOPE, templateId: `TPL_${CERT}`, notify: false });
      expect(res.status).toBe(200);
      return {
        idCard: attachment(res.body, frq(CERT, "id_card")),
        certificate: attachment(res.body, frq(CERT, "certificate")),
        body: res.body,
      };
    }

    it("만료일이 오늘이면 READY, 어제면 EXPIRED", async () => {
      const doc = await uploadDocument("ID_CARD", { expiresOn: today() });
      expect((await check()).idCard).toEqual(
        expect.objectContaining({ status: "READY", documentId: doc, documentVersion: 1, expiresAt: today() }),
      );
      t.db.conn.prepare("UPDATE documents SET expires_on = ?").run(addDays(today(), -1));
      expect((await check()).idCard).toEqual(
        expect.objectContaining({ status: "EXPIRED", documentId: doc, expiresAt: addDays(today(), -1) }),
      );
    });

    it("90일 조건에서 90일 전 발급은 READY, 91일 전은 ISSUE_TOO_OLD, 발급일 없음은 ISSUE_TOO_OLD", async () => {
      const doc = await uploadDocument("CERTIFICATE", { issuedOn: addDays(today(), -90) });
      expect((await check()).certificate).toEqual(
        expect.objectContaining({
          status: "READY",
          documentId: doc,
          issuedAt: addDays(today(), -90),
          maxIssueAgeDays: 90,
        }),
      );
      t.db.conn.prepare("UPDATE documents SET issued_on = ?").run(addDays(today(), -91));
      expect((await check()).certificate).toEqual(
        expect.objectContaining({ status: "ISSUE_TOO_OLD", documentId: doc }),
      );
      t.db.conn.prepare("UPDATE documents SET issued_on = NULL").run();
      expect((await check()).certificate).toEqual(
        expect.objectContaining({ status: "ISSUE_TOO_OLD", documentId: doc, issuedAt: null }),
      );
    });

    it("미래 발급일은 인정하지 않는다 (MISSING)", async () => {
      await uploadDocument("CERTIFICATE", { issuedOn: addDays(today(), 1) });
      expect((await check()).certificate).toEqual(expect.objectContaining({ status: "MISSING", documentId: null }));
    });

    it("오래된 문서와 새 문서가 함께 있으면 READY이고 새 문서를 고른다", async () => {
      await uploadDocument("CERTIFICATE", { issuedOn: addDays(today(), -200) });
      const fresh = await uploadDocument("CERTIFICATE", { issuedOn: addDays(today(), -10) });
      await uploadDocument("CERTIFICATE", { issuedOn: addDays(today(), -30) });
      expect((await check()).certificate).toEqual(expect.objectContaining({ status: "READY", documentId: fresh }));
    });

    it("만료됐고 오래된 문서는 발급일 문제(ISSUE_TOO_OLD)를 먼저 보여준다", async () => {
      await uploadDocument("CERTIFICATE", { issuedOn: addDays(today(), -100), expiresOn: addDays(today(), -1) });
      expect((await check()).certificate).toEqual(expect.objectContaining({ status: "ISSUE_TOO_OLD" }));
    });

    it("암호문이 열리지 않는 문서는 MISSING으로 센다", async () => {
      await uploadDocument("ID_CARD");
      t.db.conn.prepare("UPDATE documents SET file_ciphertext = X'00112233445566778899aabbccddeeff00112233'").run();
      expect((await check()).idCard).toEqual(expect.objectContaining({ status: "MISSING", documentId: null }));
    });

    it("선택 항목은 묶음 상태와 개수에서 뺀다", async () => {
      await uploadDocument("ID_CARD");
      await uploadDocument("CERTIFICATE", { issuedOn: today() });
      const { body } = await check();
      // 주소(선택)와 사진(선택)은 없지만 READY다.
      expect(body.inputInfo).toEqual(expect.objectContaining({ status: "READY", readyCount: 1, missingCount: 0 }));
      expect(body.attachments).toEqual(expect.objectContaining({ status: "READY", readyCount: 2, missingCount: 0 }));
      const photo = attachment(body as never, frq(CERT, "photo"));
      expect(photo).toEqual(expect.objectContaining({ required: false, status: "MISSING" }));
    });
  });

  describe("범위와 판정 기준", () => {
    it("범위 밖 종류의 문서가 있든 없든 응답이 완전히 같다", async () => {
      await saveProfile();
      const id = await analysis();
      const strip = (b: Record<string, unknown>) => ({ ...b, checkId: null });
      const scope = { profileCategories: ["BASIC"], documentTypes: [] };
      const before = await prepare(id, { scope, notify: false });
      await uploadDocument("ASSIGNMENT");
      const after = await prepare(id, { scope, notify: false });
      expect(strip(after.body)).toEqual(strip(before.body));
      expect(attachment(after.body, frq(TEMPLATE_ROWS.participantV2, "pre_assignment"))).toEqual(
        expect.objectContaining({ status: "OUT_OF_SCOPE", documentId: null, documentVersion: null }),
      );
      const phone = (after.body.inputInfo.items as { key: string }[]).find((i) => i.key === "PHONE");
      expect(phone).toEqual(
        expect.objectContaining({ status: "OUT_OF_SCOPE", profileFieldId: null, maskedValue: null }),
      );
      expect(after.body.inputInfo.status).toBe("CHECK_NEEDED");
      expect(after.body.attachments.status).toBe("CHECK_NEEDED");
      expect(after.body.overall).toBe("PARTIALLY_READY");
    });

    it("유효기간이 지난 개인정보는 EXPIRED이고 값은 주지 않는다", async () => {
      await saveProfile();
      t.db.conn
        .prepare("UPDATE personal_fields SET valid_until = ? WHERE field_code = 'PHONE'")
        .run(addDays(today(), -1));
      const id = await analysis();
      const res = await prepare(id, { scope: DEMO_SCOPE, notify: false });
      const phone = (res.body.inputInfo.items as { key: string }[]).find((i) => i.key === "PHONE");
      expect(phone).toEqual(expect.objectContaining({ status: "EXPIRED", profileFieldId: "PHONE", maskedValue: null }));
      expect(res.body.inputInfo).toEqual(
        expect.objectContaining({ status: "NOT_READY", readyCount: 2, missingCount: 1 }),
      );
    });

    it("AI 결과에만 있는 요구사항은 판정에 영향을 주지 않는다", async () => {
      const result = demoAiResult();
      result.infoRequirements.push({
        key: "BANK_ACCOUNT",
        label: "계좌번호",
        required: true,
        evidence: { blockId: "B02", quote: "이름" },
      });
      result.documentRequirements.push({
        name: "신분증 사본",
        docType: "ID_CARD",
        required: true,
        evidence: { blockId: "B02", quote: "사전 과제 파일" },
      });
      const id = await analysis(result);
      const res = await prepare(id, {
        scope: { profileCategories: ["BASIC", "CONTACT", "FINANCE"], documentTypes: ["ID_CARD", "ASSIGNMENT"] },
      });
      expect((res.body.inputInfo.items as { key: string }[]).map((i) => i.key)).toEqual(["NAME", "PHONE", "EMAIL"]);
      expect((res.body.attachments.items as { docType: string }[]).map((i) => i.docType)).toEqual(["ASSIGNMENT"]);
    });

    it("양식을 정하지 못하면 두 묶음은 NOT_REQUIRED, forms는 NO_TEMPLATE, overall은 PARTIALLY_READY", async () => {
      const result = demoAiResult();
      result.documentRequirements[0]!.name = "모르는 신청서";
      const id = await analysis(result);
      const detail = await http().get(`/api/analyses/${id}`).set(AUTH);
      const res = await prepare(id);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          overall: "PARTIALLY_READY",
          inputInfo: { status: "NOT_REQUIRED", readyCount: 0, missingCount: 0, items: [] },
          attachments: { status: "NOT_REQUIRED", readyCount: 0, missingCount: 0, items: [] },
          forms: [
            {
              requirementId: detail.body.documentRequirements[0].requirementId,
              name: "모르는 신청서",
              templateId: null,
              status: "NO_TEMPLATE",
              draftId: null,
              inputRequirementIds: [],
            },
          ],
          notifications: [],
        }),
      );
      const row = t.db.conn.prepare("SELECT template_id FROM preparation_checks").get() as { template_id: null };
      expect(row.template_id).toBeNull();
    });

    it("이 분석과 양식으로 만든 초안이 있으면 DRAFTED, 모두 준비되면 overall READY", async () => {
      await saveProfile();
      await uploadDocument("ASSIGNMENT");
      const id = await analysis();
      const analysisRow = (
        t.db.conn.prepare("SELECT id FROM analyses WHERE public_id = ?").get(id.slice(4)) as { id: number }
      ).id;
      const draft = randomUUID();
      const insert = t.db.conn.prepare("INSERT INTO form_drafts(template_id, public_id, analysis_id) VALUES (?, ?, ?)");
      insert.run(TEMPLATE_ROWS.participantV2, randomUUID(), analysisRow);
      insert.run(TEMPLATE_ROWS.participantV2, draft, analysisRow);
      insert.run(TEMPLATE_ROWS.participantV2, randomUUID(), null);
      const res = await prepare(id);
      expect(res.body.forms[0]).toEqual(expect.objectContaining({ status: "DRAFTED", draftId: `DRF_${draft}` }));
      expect(res.body.overall).toBe("READY");
    });
  });

  describe("누락 알림", () => {
    it("두 번 실행해도 알림은 1개, 문서를 등록하면 해제, 문서를 지우고 다시 확인하면 새로 생긴다", async () => {
      await saveProfile();
      const id = await analysis();
      const first = await prepare(id);
      const second = await prepare(id);
      expect(first.body.notifications).toHaveLength(1);
      expect(second.body.notifications).toEqual([]);
      const key = `missing|${id}|${frq(TEMPLATE_ROWS.participantV2, "pre_assignment")}`;
      expect(openNotifications()).toEqual([{ type: "MISSING_ATTACHMENT", dedupe_key: key }]);

      const doc = await uploadDocument("ASSIGNMENT");
      expect(openNotifications()).toEqual([]);

      const del = await http().delete(`/api/vault/documents/${doc}?currentVersion=1`).set(AUTH);
      expect(del.status).toBe(200);
      const third = await prepare(id);
      expect(third.body.notifications).toHaveLength(1);
      expect(third.body.notifications[0].notificationId).not.toBe(first.body.notifications[0].notificationId);
    });

    it("개인정보를 저장하면 MISSING_INFO 알림이 해제된다", async () => {
      const id = await analysis();
      await prepare(id);
      expect(openNotifications().filter((n) => n.type === "MISSING_INFO")).toHaveLength(3);
      await saveProfile();
      expect(openNotifications().filter((n) => n.type === "MISSING_INFO")).toEqual([]);
    });

    it("범위 밖 항목은 알림을 만들지 않는다", async () => {
      const id = await analysis();
      await prepare(id, { scope: { profileCategories: [], documentTypes: [] } });
      expect(openNotifications()).toEqual([]);
    });
  });

  describe("MCP 도구용 checkForTool", () => {
    const tool = () => t.app.get(PreparationService);

    it("BASIC·CONTACT만 허용한 뒤 도구가 FINANCE를 요청하면 SCOPE_MISMATCH이고 계좌번호 행을 읽지 않는다", async () => {
      await saveProfile({ BANK_ACCOUNT: ["FINANCE", "110-123-456789"] });
      const id = await analysis();
      await prepare(id, { scope: DEMO_SCOPE, notify: false });

      const crypto = t.app.get(FieldCrypto);
      const openJson = vi.spyOn(crypto, "openJson");
      const open = vi.spyOn(crypto, "open");
      let error: unknown;
      try {
        tool().checkForTool(id, { profileCategories: ["FINANCE"] });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).getStatus()).toBe(403);
      expect((error as ApiError).code).toBe("SCOPE_MISMATCH");
      const aads = [...openJson.mock.calls, ...open.mock.calls].map((c) => String(c[1]));
      expect(aads.some((a) => a.startsWith("personal_fields|BANK_ACCOUNT"))).toBe(false);

      const audit = t.db.conn
        .prepare(
          "SELECT actor, channel, action, result, reason_code, used_fields FROM audit_logs WHERE action = 'TOOL_CALL'",
        )
        .all() as { used_fields: string }[];
      expect(audit).toEqual([
        expect.objectContaining({
          actor: "AI_TOOL",
          channel: "MCP",
          action: "TOOL_CALL",
          result: "BLOCKED",
          reason_code: "SCOPE_MISMATCH",
        }),
      ]);
      expect(JSON.parse(audit[0]!.used_fields)).toEqual(["BANK_ACCOUNT"]);
      expect(JSON.stringify(audit)).not.toContain("110-123");
    });

    it("이 API로 정한 범위 안이면 같은 판정을 주고, preparation_checks와 notifications의 행 수가 그대로다", async () => {
      await saveProfile();
      const id = await analysis();
      const user = await prepare(id);
      const checks = count("preparation_checks");
      const notifications = count("notifications");

      const res = tool().checkForTool(id, { profileCategories: ["BASIC"], documentTypes: [] });
      expect(count("preparation_checks")).toBe(checks);
      expect(count("notifications")).toBe(notifications);
      expect(res.notifications).toEqual([]);
      expect(res.inputInfo.items.find((i) => i.key === "PHONE")?.status).toBe("OUT_OF_SCOPE");
      expect(res.attachments.items[0]?.status).toBe("OUT_OF_SCOPE");

      const same = tool().checkForTool(id, {});
      expect({ ...same, checkId: null, notifications: [] }).toEqual({ ...user.body, checkId: null, notifications: [] });
    });

    it("사용자가 범위를 정한 적이 없으면 SCOPE_MISMATCH", async () => {
      const id = await analysis();
      expect(() => tool().checkForTool(id, {})).toThrow(ApiError);
      expect(count("preparation_checks")).toBe(0);
    });
  });
});
