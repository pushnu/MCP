import { randomUUID } from "node:crypto";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { draftFileAad } from "../src/document/draft.repository.js";
import { detectFileType } from "../src/document-vault/file-type.js";
import { alignClockToRealTime, approved, DRAFT_MAPPINGS, saveDemoProfile } from "./support/approvals.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TemplateFixture } from "./support/templates.js";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** 응답 본문을 Buffer로 받는다. */
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe("D-05 초안 DOCX 내보내기", () => {
  let t: TestApp;
  let fixture: TemplateFixture;

  beforeEach(async () => {
    fixture = new TemplateFixture();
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
  const exportDraft = (draftId: string, body: object) =>
    http()
      .post(`/api/drafts/${draftId}/export`)
      .set(AUTH)
      .send(body)
      .buffer(true)
      .parse(binary as never);
  const exportCount = () => (t.db.conn.prepare("SELECT COUNT(*) AS n FROM draft_exports").get() as { n: number }).n;
  const errorOf = (res: request.Response) =>
    JSON.parse((res.body as Buffer).toString("utf8")) as {
      error: { code: string };
    };

  async function createDraft(): Promise<string> {
    const approvalId = await approved(t, {
      actionType: "DOCUMENT_DRAFT",
      purpose: "직무교육 참가자 정보 확인서 작성",
      target: { templateId: "TPL_2", fieldMappings: DRAFT_MAPPINGS, documentIds: [] },
    });
    const res = await http().post("/api/drafts").set(AUTH).send({ approvalId, operationId: randomUUID() });
    expect(res.status).toBe(201);
    return res.body.draftId as string;
  }

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      const res = await http().post(`/api/drafts/DRF_${randomUUID()}/export`).send({ confirmPlaintextExport: true });
      expect(res.status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      const draftId = await createDraft();
      t.keys.close();
      expect((await exportDraft(draftId, { confirmPlaintextExport: true })).status).toBe(423);
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      const draftId = await createDraft();
      const res = await exportDraft(draftId, { confirmPlaintextExport: true, path: "C:\\Users\\roby" });
      expect(res.status).toBe(400);
      expect(errorOf(res).error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const draftId = await createDraft();
      const res = await http()
        .post(`/api/drafts/${draftId}/export?dir=tmp`)
        .set(AUTH)
        .send({ confirmPlaintextExport: true });
      expect(res.status).toBe(400);
    });

    it("confirmPlaintextExport가 없으면 400", async () => {
      const draftId = await createDraft();
      expect((await exportDraft(draftId, {})).status).toBe(400);
    });

    it("없는 초안은 404", async () => {
      const res = await exportDraft(`DRF_${randomUUID()}`, { confirmPlaintextExport: true });
      expect(res.status).toBe(404);
    });
  });

  it("받은 바이트가 저장한 DOCX와 같고 Word 형식으로 열린다", async () => {
    const draftId = await createDraft();
    const res = await exportDraft(draftId, { fileName: "참가자_정보_확인서.docx", confirmPlaintextExport: true });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe(DOCX_TYPE);
    expect(res.headers["cache-control"]).toBe("no-store");
    const uuid = draftId.slice(4);
    const row = t.db.conn.prepare("SELECT file_ciphertext FROM form_drafts WHERE public_id = ?").get(uuid) as {
      file_ciphertext: Buffer;
    };
    const stored = t.app.get(FieldCrypto).open(row.file_ciphertext, draftFileAad(uuid));
    expect(Buffer.compare(res.body as Buffer, stored)).toBe(0);
    expect(detectFileType(res.body as Buffer, "out.docx")).toBe("docx");
  });

  it("한글 파일 이름이 그대로 복원되고 상태·이력이 남는다", async () => {
    const draftId = await createDraft();
    const res = await exportDraft(draftId, { fileName: "참가자_정보_확인서.docx", confirmPlaintextExport: true });
    const disposition = res.headers["content-disposition"] as string;
    expect(disposition).toBe(
      "attachment; filename*=UTF-8''%EC%B0%B8%EA%B0%80%EC%9E%90_%EC%A0%95%EB%B3%B4_%ED%99%95%EC%9D%B8%EC%84%9C.docx",
    );
    expect(decodeURIComponent(disposition.split("''")[1]!)).toBe("참가자_정보_확인서.docx");

    const draft = (await http().get(`/api/drafts/${draftId}`).set(AUTH)).body;
    expect(draft.status).toBe("EXPORTED");
    expect(draft.exports).toEqual([
      {
        fileName: "참가자_정보_확인서.docx",
        exportedAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
      },
    ]);
  });

  it("이름을 주지 않으면 '양식이름_날짜.docx'로 보낸다", async () => {
    const draftId = await createDraft();
    const res = await exportDraft(draftId, { confirmPlaintextExport: true });
    expect(res.status).toBe(200);
    const name = decodeURIComponent((res.headers["content-disposition"] as string).split("''")[1]!);
    expect(name).toMatch(/^참가자_정보_확인서_\d{4}-\d{2}-\d{2}\.docx$/);
  });

  it.each([
    ["경로 구분자", "..\\roby.docx"],
    ["슬래시", "a/b.docx"],
    ["줄바꿈", "a\r\nSet-Cookie: x.docx"],
    ["확장자", "roby.exe"],
    ["너무 긴 이름", `${"가".repeat(120)}.docx`],
  ])("%s가 든 이름은 400이고 기록이 없다", async (_name, fileName) => {
    const draftId = await createDraft();
    const res = await exportDraft(draftId, { fileName, confirmPlaintextExport: true });
    expect(res.status).toBe(400);
    expect(exportCount()).toBe(0);
  });

  it("확인이 없으면 403 EXPORT_NOT_CONFIRMED이고 기록이 없다", async () => {
    const draftId = await createDraft();
    const res = await exportDraft(draftId, { confirmPlaintextExport: false });
    expect(res.status).toBe(403);
    expect(errorOf(res).error.code).toBe("EXPORT_NOT_CONFIRMED");
    expect(exportCount()).toBe(0);
    expect((await http().get(`/api/drafts/${draftId}`).set(AUTH)).body.status).toBe("CREATED");
    const logs = (await http().get("/api/audit-logs").set(AUTH)).body.items as { action: string }[];
    expect(logs.filter((l) => l.action === "DRAFT_EXPORTED")).toEqual([]);
  });

  it("파일 암호문이 열리지 않으면 422이고 기록이 없다", async () => {
    const a = await createDraft();
    const b = await createDraft();
    const blob = t.db.conn.prepare("SELECT file_ciphertext FROM form_drafts WHERE public_id = ?").get(b.slice(4)) as {
      file_ciphertext: Buffer;
    };
    t.db.conn
      .prepare("UPDATE form_drafts SET file_ciphertext = ? WHERE public_id = ?")
      .run(blob.file_ciphertext, a.slice(4));
    const res = await exportDraft(a, { confirmPlaintextExport: true });
    expect(res.status).toBe(422);
    expect(exportCount()).toBe(0);
  });

  it("내보내기를 감사 기록에 남기고 파일 이름은 넣지 않는다", async () => {
    const draftId = await createDraft();
    await exportDraft(draftId, { fileName: "김로비_확인서.docx", confirmPlaintextExport: true });
    const logs = (await http().get("/api/audit-logs").set(AUTH)).body.items as { action: string; result: string }[];
    const exported = logs.filter((l) => l.action === "DRAFT_EXPORTED");
    expect(exported.map((l) => l.result)).toEqual(["SUCCEEDED"]);
    expect(JSON.stringify(exported)).not.toContain("김로비");
  });

  it("두 번 내보내면 이력이 2개다", async () => {
    const draftId = await createDraft();
    await exportDraft(draftId, { fileName: "첫째.docx", confirmPlaintextExport: true });
    await exportDraft(draftId, { fileName: "둘째.docx", confirmPlaintextExport: true });
    expect(exportCount()).toBe(2);
  });
});
