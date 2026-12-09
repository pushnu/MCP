import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { DocxRenderer } from "../src/document/docx-renderer.js";
import { draftFileAad, draftInputAad, type DraftInputEnvelope } from "../src/document/draft.repository.js";
import { readZipEntry } from "../src/source/text-extractor.js";
import { alignClockToRealTime, approved, DRAFT_MAPPINGS, saveDemoProfile } from "./support/approvals.js";
import { zip } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TemplateFixture } from "./support/templates.js";

const URL = "/api/drafts";

/** 칸 자리표시 {{fieldKey}}가 든 양식. 연락처 자리표시는 Word처럼 여러 run으로 쪼개 둔다. */
function participantTemplate(): Buffer {
  const p = (inner: string) => `<w:p>${inner}</w:p>`;
  const r = (text: string) => `<w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r>`;
  const body = [
    p(r("참가자 정보 확인서")),
    p(r("이름: {{participant_name}}")),
    p(`${r("연락처: {{partici")}${r("pant_phone}")}${r("}")}`),
    p(r("이메일: {{participant_email}}")),
    p(r("작성일: {{written_date}}")),
  ].join("");
  return zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": "<w:styles/>",
  });
}

/** document.xml의 문단 글자들 (run을 합치고 줄바꿈은 \n) */
function paragraphs(docx: Buffer): string[] {
  const xml = readZipEntry(docx, "word/document.xml")!.toString("utf8");
  return [...xml.matchAll(/<w:p>(.*?)<\/w:p>/g)].map((m) =>
    [...m[1]!.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:br\/>/g)]
      .map((x) => (x[0] === "<w:br/>" ? "\n" : x[1]!))
      .join("")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&"),
  );
}

describe("D-03 서류 초안 생성", () => {
  let t: TestApp;
  let fixture: TemplateFixture;

  beforeEach(async () => {
    fixture = new TemplateFixture();
    writeFileSync(join(fixture.dir, "PARTICIPANT_INFO", "v2.docx"), participantTemplate());
    t = await createTestApp({ overrides: [fixture.override()], seed: (db) => seedTemplates(db) });
    t.unlock();
    alignClockToRealTime(t);
    await saveDemoProfile(t);
  });
  afterEach(async () => {
    await t.close();
    fixture.remove();
  });

  const http = () => request(t.app.getHttpServer());
  const execute = (approvalId: string, operationId: string = randomUUID()) =>
    http().post(URL).set(AUTH).send({ approvalId, operationId });
  const draftApproval = (mappings = DRAFT_MAPPINGS) =>
    approved(t, {
      actionType: "DOCUMENT_DRAFT",
      purpose: "직무교육 참가자 정보 확인서 작성",
      target: { templateId: "TPL_2", fieldMappings: mappings, documentIds: [] },
    });
  const draftCount = () => (t.db.conn.prepare("SELECT COUNT(*) AS n FROM form_drafts").get() as { n: number }).n;
  const storedFile = (draftId: string): Buffer => {
    const uuid = draftId.slice(4);
    const row = t.db.conn.prepare("SELECT file_ciphertext FROM form_drafts WHERE public_id = ?").get(uuid) as {
      file_ciphertext: Buffer;
    };
    return t.app.get(FieldCrypto).open(row.file_ciphertext, draftFileAad(uuid));
  };
  const saveProfile = async (key: string, category: string, value: string) => {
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
  };

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      const res = await http().post(URL).send({ approvalId: "APR_x", operationId: randomUUID() });
      expect(res.status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await execute(`APR_${randomUUID()}`)).status).toBe(423);
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      const res = await http()
        .post(URL)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: randomUUID(), values: { participant_name: "x" } });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const res = await http()
        .post(`${URL}?preview=1`)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: randomUUID() });
      expect(res.status).toBe(400);
    });

    it("operationId가 UUID가 아니면 400", async () => {
      const res = await http()
        .post(URL)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: "op" });
      expect(res.status).toBe(400);
    });

    it("없는 승인은 404", async () => {
      expect((await execute(`APR_${randomUUID()}`)).status).toBe(404);
    });
  });

  it("명세 예시와 같은 구조로 201을 답한다", async () => {
    const approvalId = await draftApproval();
    const res = await execute(approvalId);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      draftId: expect.stringMatching(/^DRF_[0-9a-f-]{36}$/),
      analysisId: null,
      templateId: "TPL_2",
      templateVersion: 2,
      status: "CREATED",
      filledFields: [
        { fieldKey: "participant_name", label: "참가자 이름", maskedValue: "김*비" },
        { fieldKey: "participant_phone", label: "연락처", maskedValue: "010-****-0000" },
        { fieldKey: "participant_email", label: "이메일", maskedValue: "ro**@example.test" },
      ],
      emptyFields: [{ fieldKey: "written_date", label: "작성일", reason: "NOT_IN_APPROVAL" }],
      approvalId,
      alreadyProcessed: false,
      createdAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
    expect(JSON.stringify(res.body)).not.toContain("김로비");
  });

  it("만든 DOCX를 다시 열면 세 칸의 값이 정확하고 승인에 없는 칸은 비어 있다", async () => {
    const res = await execute(await draftApproval());
    const docx = storedFile(res.body.draftId);
    expect(paragraphs(docx)).toEqual([
      "참가자 정보 확인서",
      "이름: 김로비",
      "연락처: 010-0000-0000",
      "이메일: roby@example.test",
      "작성일: ",
    ]);
    expect(readZipEntry(docx, "word/styles.xml")!.toString("utf8")).toBe("<w:styles/>");
  });

  it("입력 값은 칸별 {value, profileFieldId, revision}으로 암호화해 저장한다", async () => {
    const res = await execute(await draftApproval());
    const uuid = res.body.draftId.slice(4);
    const row = t.db.conn
      .prepare("SELECT input_ciphertext, status, approval_id FROM form_drafts WHERE public_id = ?")
      .get(uuid) as { input_ciphertext: Buffer; status: string; approval_id: number | null };
    expect(row.status).toBe("CREATED");
    expect(row.approval_id).not.toBeNull();
    expect(row.input_ciphertext.toString("utf8")).not.toContain("김로비");
    const input = t.app.get(FieldCrypto).openJson<DraftInputEnvelope>(row.input_ciphertext, draftInputAad(uuid));
    expect(input.fields).toEqual([
      { fieldKey: "participant_name", value: "김로비", profileFieldId: "NAME", revision: 1 },
      { fieldKey: "participant_phone", value: "010-0000-0000", profileFieldId: "PHONE", revision: 1 },
      { fieldKey: "participant_email", value: "roby@example.test", profileFieldId: "EMAIL", revision: 1 },
    ]);
  });

  it("값에 <, &, 줄바꿈, 중괄호가 있어도 문서가 깨지지 않고 글자 그대로 들어간다", async () => {
    await saveProfile("EMAIL", "CONTACT", "a<b>&c@example.test");
    await saveProfile("NAME", "BASIC", "김로비 {{participant_phone}}\n둘째 줄 ]]>");
    const res = await execute(await draftApproval());
    expect(res.status).toBe(201);
    const docx = storedFile(res.body.draftId);
    const xml = readZipEntry(docx, "word/document.xml")!.toString("utf8");
    expect(xml).not.toContain("<b>");
    expect(xml).not.toContain("&c");
    expect(paragraphs(docx)).toEqual([
      "참가자 정보 확인서",
      "이름: 김로비 {{participant_phone}}\n둘째 줄 ]]>",
      "연락처: 010-0000-0000",
      "이메일: a<b>&c@example.test",
      "작성일: ",
    ]);
  });

  it("승인에 없는 항목은 복호화하지 않는다", async () => {
    const approvalId = await draftApproval(DRAFT_MAPPINGS.slice(0, 2));
    const crypto = t.app.get(FieldCrypto);
    const openJson = vi.spyOn(crypto, "openJson");
    const res = await execute(approvalId);
    expect(res.status).toBe(201);
    const aads = openJson.mock.calls.map((c) => String(c[1]));
    expect(aads.some((a) => a.includes("NAME"))).toBe(true);
    expect(aads.some((a) => a.includes("EMAIL"))).toBe(false);
    expect(res.body.emptyFields).toEqual([
      { fieldKey: "participant_email", label: "이메일", reason: "NOT_IN_APPROVAL" },
      { fieldKey: "written_date", label: "작성일", reason: "NOT_IN_APPROVAL" },
    ]);
    expect(paragraphs(storedFile(res.body.draftId))[3]).toBe("이메일: ");
  });

  it("승인 뒤 PHONE을 바꾸면 409이고 초안이 생기지 않는다", async () => {
    const approvalId = await draftApproval();
    await saveProfile("PHONE", "CONTACT", "010-1111-2222");
    const res = await execute(approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_APPROVAL");
    expect(draftCount()).toBe(0);
  });

  it("무효화 없이 항목 revision이 바뀌어도 409 STALE_APPROVAL", async () => {
    const approvalId = await draftApproval();
    t.db.conn.prepare("UPDATE personal_fields SET revision = revision + 1 WHERE field_code = 'PHONE'").run();
    const res = await execute(approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_APPROVAL");
    expect(draftCount()).toBe(0);
  });

  it("같은 operationId 재요청은 200이고 초안은 1개, 동시에 두 번 보내도 1개", async () => {
    const approvalId = await draftApproval();
    const operationId = randomUUID();
    const [a, b] = await Promise.all([execute(approvalId, operationId), execute(approvalId, operationId)]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 201]);
    const again = await execute(approvalId, operationId);
    expect(again.status).toBe(200);
    const first = a.status === 201 ? a.body : b.body;
    expect(again.body).toEqual({ ...first, alreadyProcessed: true });
    expect(draftCount()).toBe(1);
  });

  it("다른 operationId로 다시 실행하면 403 (승인은 이미 COMPLETED)", async () => {
    const approvalId = await draftApproval();
    expect((await execute(approvalId)).status).toBe(201);
    const res = await execute(approvalId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("APPROVAL_REQUIRED");
    expect(draftCount()).toBe(1);
  });

  it("일정 승인으로는 초안을 만들 수 없다 (403 SCOPE_MISMATCH)", async () => {
    const { insertEvent } = await import("./support/calendar.js");
    const eventId = insertEvent(t, {
      title: "개인 약속",
      start: Date.UTC(2026, 11, 5, 6) / 1000,
      end: Date.UTC(2026, 11, 5, 7) / 1000,
    });
    const approvalId = await approved(t, {
      actionType: "CALENDAR_DELETE",
      purpose: "삭제",
      target: { eventId, eventRevision: 1 },
    });
    const res = await execute(approvalId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("SCOPE_MISMATCH");
  });

  it("렌더 실패는 500 OUTPUT_WRITE_FAILED이고 같은 승인으로 다시 실행할 수 있다", async () => {
    const approvalId = await draftApproval();
    const renderer = t.app.get(DocxRenderer);
    const spy = vi.spyOn(renderer, "render").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    const operationId = randomUUID();
    const failed = await execute(approvalId, operationId);
    expect(failed.status).toBe(500);
    expect(failed.body.error.code).toBe("OUTPUT_WRITE_FAILED");
    expect(JSON.stringify(failed.body)).not.toContain("disk full");
    expect(draftCount()).toBe(0);
    spy.mockRestore();

    const retried = await execute(approvalId, operationId);
    expect(retried.status).toBe(201);
    expect(draftCount()).toBe(1);
  });

  it("성공·실패를 감사 기록에 남기고 값은 넣지 않는다", async () => {
    const approvalId = await draftApproval();
    await execute(approvalId);
    const stale = await draftApproval();
    await saveProfile("PHONE", "CONTACT", "010-1111-2222");
    await execute(stale);
    const logs = (await http().get("/api/audit-logs").set(AUTH)).body.items as {
      action: string;
      result: string;
      usedFields: string[];
    }[];
    const drafts = logs.filter((l) => l.action === "DRAFT_CREATED");
    expect(drafts.map((l) => l.result).sort()).toEqual(["FAILED", "SUCCEEDED"]);
    expect(JSON.stringify(drafts)).not.toContain("김로비");
    expect(JSON.stringify(drafts)).not.toContain("010-0000-0000");
  });
});
