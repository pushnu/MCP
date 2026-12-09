import request from "supertest";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";

/** supertest가 바이너리 응답을 Buffer로 모으게 한다. */
function binary(res: request.Response, cb: (err: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
}

describe("B-09 보관 문서 파일 받기", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  async function upload(content: Buffer, fileName: string): Promise<string> {
    const res = await http()
      .post(URL)
      .set(AUTH)
      .attach("files", content, fileName)
      .field("metadata", JSON.stringify([{ title: "직무교육 안내", docType: "ETC" }]));
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }
  const getFile = (id: string, query: Record<string, string | number> = {}) =>
    http().get(`${URL}/${id}/file`).query(query).set(AUTH).buffer(true).parse(binary);
  const exportLogs = () =>
    (
      t.db.conn.prepare("SELECT count(*) AS n FROM audit_logs WHERE action = 'DOCUMENT_EXPORTED'").get() as {
        n: number;
      }
    ).n;

  it("200이고 올린 바이트와 헤더가 명세와 같다", async () => {
    const pdf = sampleFiles.pdf("직무교육 안내");
    const id = await upload(pdf, "직무교육 안내.pdf");
    const res = await getFile(id);
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body as Buffer, pdf)).toBe(0);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-document-version"]).toBe("1");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent("직무교육 안내.pdf")}`,
    );
  });

  it("이전 버전을 번호로 받고, 없는 버전은 404", async () => {
    const v1 = sampleFiles.txt("김로비 메모 1");
    const id = await upload(v1, "memo.txt");
    const v2 = sampleFiles.txt("김로비 메모 2");
    const up = await http()
      .post(`${URL}/${id}/versions`)
      .set(AUTH)
      .attach("file", v2, "memo.txt")
      .field("currentVersion", "1");
    expect(up.status).toBe(201);

    const current = await getFile(id);
    expect(current.headers["x-document-version"]).toBe("2");
    expect(Buffer.compare(current.body as Buffer, v2)).toBe(0);
    const old = await getFile(id, { version: 1 });
    expect(old.status).toBe(200);
    expect(old.headers["x-document-version"]).toBe("1");
    expect(Buffer.compare(old.body as Buffer, v1)).toBe(0);
    expect((await getFile(id, { version: 3 })).status).toBe(404);
  });

  it("EXPORT만 감사 기록을 남기고 파일 이름은 기록하지 않는다", async () => {
    const id = await upload(sampleFiles.png(), "photo.png");
    expect((await getFile(id)).status).toBe(200);
    expect((await getFile(id, { purpose: "PREVIEW" })).status).toBe(200);
    expect(exportLogs()).toBe(0);
    expect((await getFile(id, { purpose: "EXPORT" })).status).toBe(200);
    expect(exportLogs()).toBe(1);
    const log = t.db.conn
      .prepare("SELECT target_type, target_id, result FROM audit_logs WHERE action = 'DOCUMENT_EXPORTED'")
      .get();
    expect(log).toEqual({ target_type: "DOCUMENT", target_id: id, result: "SUCCEEDED" });
  });

  it("없는 문서는 404", async () => {
    expect((await getFile("DOC_00000000-0000-4000-8000-000000000000")).status).toBe(404);
  });

  it("형식이 틀리거나 정의되지 않은 쿼리는 400", async () => {
    const id = await upload(sampleFiles.pdf(), "a.pdf");
    for (const query of [{ version: 0 }, { version: "x" }, { purpose: "SAVE" }, { path: "C:\\tmp" }]) {
      const res = await http().get(`${URL}/${id}/file`).query(query).set(AUTH);
      expect(res.status, JSON.stringify(query)).toBe(400);
    }
  });

  it("잠금 중이면 423", async () => {
    const id = await upload(sampleFiles.pdf(), "a.pdf");
    t.keys.close();
    expect((await getFile(id)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await upload(sampleFiles.pdf(), "a.pdf");
    expect((await http().get(`${URL}/${id}/file`)).status).toBe(401);
  });
});
