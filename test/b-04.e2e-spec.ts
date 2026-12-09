import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import request from "supertest";
import { AfterCommit } from "../src/core/after-commit.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";

interface Upload {
  name: string;
  content: Buffer;
}
const meta = (title: string, docType = "ETC", extra: object = {}) => ({
  title,
  docType,
  issuedAt: null,
  expiresAt: null,
  tags: [],
  ...extra,
});

describe("B-04 개인정보 파일 일괄 등록", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const upload = (files: Upload[], metadata: unknown, extra: (r: request.Test) => request.Test = (r) => r) => {
    let r = request(t.app.getHttpServer()).post(URL).set(AUTH);
    for (const f of files) r = r.attach("files", f.content, f.name);
    if (metadata !== undefined)
      r = r.field("metadata", typeof metadata === "string" ? metadata : JSON.stringify(metadata));
    return extra(r);
  };
  const docCount = () => (t.db.conn.prepare("SELECT count(*) AS n FROM documents").get() as { n: number }).n;
  const docRows = () =>
    t.db.conn
      .prepare(
        "SELECT document_type_code, issued_on, expires_on, current_version, size_bytes, created_at, updated_at FROM documents ORDER BY id",
      )
      .all();

  it("PDF 1개와 BMP 1개를 보내면 207, STORED 1, FAILED 1이고 명세 예시와 같은 구조다", async () => {
    const res = await upload(
      [
        { name: "resume.pdf", content: sampleFiles.pdf() },
        { name: "photo.bmp", content: sampleFiles.bmp() },
      ],
      [meta("이력서", "RESUME"), meta("증명사진", "PHOTO")],
    );
    expect(res.status).toBe(207);
    expect(res.body).toEqual({
      results: [
        {
          index: 0,
          fileName: "resume.pdf",
          status: "STORED",
          documentId: expect.stringMatching(/^DOC_[0-9a-f-]{36}$/),
          version: 1,
          duplicateOf: null,
          error: null,
        },
        {
          index: 1,
          fileName: "photo.bmp",
          status: "FAILED",
          documentId: null,
          version: null,
          duplicateOf: null,
          error: { code: "UNSUPPORTED_FILE_TYPE", message: "지원하지 않는 파일 형식입니다." },
        },
      ],
      storedCount: 1,
      failedCount: 1,
    });
    expect(docRows()).toEqual([
      {
        document_type_code: "RESUME",
        issued_on: null,
        expires_on: null,
        current_version: 1,
        size_bytes: sampleFiles.pdf().length,
        created_at: t.clock.now(),
        updated_at: t.clock.now(),
      },
    ]);
  });

  it("PDF·JPG·PNG·DOCX·TXT를 모두 저장하면 201", async () => {
    const res = await upload(
      [
        { name: "a.pdf", content: sampleFiles.pdf() },
        { name: "b.JPG", content: sampleFiles.jpg() },
        { name: "b2.jpeg", content: sampleFiles.jpg("other") },
        { name: "c.png", content: sampleFiles.png() },
        { name: "d.docx", content: sampleFiles.docx() },
        { name: "e.txt", content: sampleFiles.txt() },
      ],
      ["a", "b", "b2", "c", "d", "e"].map((title) => meta(title)),
    );
    expect(res.status).toBe(201);
    expect(res.body.storedCount).toBe(6);
    expect(res.body.failedCount).toBe(0);
    expect(docCount()).toBe(6);
  });

  it("DB 파일 바이트에 파일 내용·이름·제목·태그가 없다", async () => {
    const content = sampleFiles.txt("김로비의 비밀 과제 본문 0123456789");
    const res = await upload(
      [{ name: "김로비_사전과제.txt", content }],
      [meta("김로비 사전 과제", "ASSIGNMENT", { tags: ["로비태그"], issuedAt: "2026-11-01", expiresAt: "2027-11-01" })],
    );
    expect(res.status).toBe(201);
    t.db.conn.pragma("wal_checkpoint(TRUNCATE)");
    const dir = dirname(t.db.conn.name);
    const bytes = Buffer.concat(readdirSync(dir).map((name) => readFileSync(join(dir, name))));
    for (const secret of [
      content,
      Buffer.from("김로비_사전과제"),
      Buffer.from("김로비 사전 과제"),
      Buffer.from("로비태그"),
    ])
      expect(bytes.includes(secret)).toBe(false);
    // 종류와 발급일·만료일은 조회용으로 평문이다.
    expect(docRows()[0]).toMatchObject({
      document_type_code: "ASSIGNMENT",
      issued_on: "2026-11-01",
      expires_on: "2027-11-01",
    });
  });

  it("같은 파일을 두 번 등록하면 documents 행은 1개", async () => {
    const first = await upload([{ name: "resume.pdf", content: sampleFiles.pdf() }], [meta("이력서", "RESUME")]);
    const id = first.body.results[0].documentId as string;
    const second = await upload(
      [{ name: "resume-copy.pdf", content: sampleFiles.pdf() }],
      [meta("이력서 사본", "RESUME")],
    );
    expect(second.status).toBe(201);
    expect(second.body.results[0]).toEqual({
      index: 0,
      fileName: "resume-copy.pdf",
      status: "STORED",
      documentId: id,
      version: 1,
      duplicateOf: id,
      error: null,
    });
    expect(docCount()).toBe(1);
  });

  it("한 요청 안의 같은 파일도 하나만 저장한다", async () => {
    const res = await upload(
      [
        { name: "a.pdf", content: sampleFiles.pdf() },
        { name: "b.pdf", content: sampleFiles.pdf() },
      ],
      [meta("a"), meta("b")],
    );
    expect(res.status).toBe(201);
    const [a, b] = res.body.results;
    expect(a.duplicateOf).toBeNull();
    expect(b.duplicateOf).toBe(a.documentId);
    expect(b.documentId).toBe(a.documentId);
    expect(docCount()).toBe(1);
  });

  it("같은 종류의 다른 증명서 2개는 각각 저장된다", async () => {
    const res = await upload(
      [
        { name: "cert-1.pdf", content: sampleFiles.pdf("certificate 2025") },
        { name: "cert-2.pdf", content: sampleFiles.pdf("certificate 2026") },
      ],
      [meta("재학증명서 2025", "CERTIFICATE"), meta("재학증명서 2026", "CERTIFICATE")],
    );
    expect(res.status).toBe(201);
    expect(res.body.results[0].documentId).not.toBe(res.body.results[1].documentId);
    expect(docCount()).toBe(2);
  });

  it("확장자만 pdf로 바꾼 파일, DOCX가 아닌 ZIP, 빈 파일은 FAILED", async () => {
    const res = await upload(
      [
        { name: "fake.pdf", content: sampleFiles.png() },
        { name: "fake.docx", content: sampleFiles.zipOnly() },
        { name: "empty.txt", content: Buffer.alloc(0) },
        { name: "binary.txt", content: Buffer.from([0x00, 0x01, 0x02, 0xff]) },
        { name: "noext", content: sampleFiles.pdf() },
      ],
      ["a", "b", "c", "d", "e"].map((title) => meta(title)),
    );
    expect(res.status).toBe(207);
    expect(res.body.storedCount).toBe(0);
    expect(res.body.failedCount).toBe(5);
    for (const r of res.body.results) expect(r.error.code).toBe("UNSUPPORTED_FILE_TYPE");
    expect(docCount()).toBe(0);
  });

  it("20MB 초과는 413 FILE_TOO_LARGE", async () => {
    const big = Buffer.concat([sampleFiles.pdf(), Buffer.alloc(20 * 1024 * 1024)]);
    const res = await upload([{ name: "big.pdf", content: big }], [meta("큰 파일")]);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: { code: "FILE_TOO_LARGE", message: expect.any(String) } });
    expect(docCount()).toBe(0);
  });

  it("한글 파일명이 그대로 조회되고 경로 문자는 지운다", async () => {
    const res = await upload(
      [
        { name: "김로비_이력서.pdf", content: sampleFiles.pdf() },
        { name: "..\\..\\windows\\증명사진.png", content: sampleFiles.png() },
      ],
      [meta("이력서"), meta("사진")],
    );
    expect(res.status).toBe(201);
    expect(res.body.results.map((r: { fileName: string }) => r.fileName)).toEqual([
      "김로비_이력서.pdf",
      "증명사진.png",
    ]);
  });

  it("ASSIGNMENT를 등록하면 커밋 뒤 첨부 누락 재계산(recheckOpen)을 부른다", async () => {
    const recheck = vi.fn(() => {
      expect(t.db.conn.inTransaction).toBe(false);
      expect(docCount()).toBe(1);
    });
    t.app.get(AfterCommit).register("recheckOpen", recheck);
    const res = await upload([{ name: "과제.docx", content: sampleFiles.docx() }], [meta("사전 과제", "ASSIGNMENT")]);
    expect(res.status).toBe(201);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("metadata 개수가 파일 개수와 다르면 400", async () => {
    const res = await upload([{ name: "a.pdf", content: sampleFiles.pdf() }], [meta("a"), meta("b")]);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: "metadata 개수가 파일 개수와 다릅니다." },
    });
    expect(docCount()).toBe(0);
  });

  it("metadata가 없거나 JSON이 아니거나 항목이 틀리면 400", async () => {
    const file = [{ name: "a.pdf", content: sampleFiles.pdf() }];
    for (const metadata of [
      undefined,
      "not json",
      "{}",
      [meta("")],
      [meta("a", "PASSPORT")],
      [meta("a", "ETC", { issuedAt: "2026-02-30" })],
      [meta("a", "ETC", { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })],
      [meta("a", "ETC", { tags: ["x".repeat(31)] })],
      [meta("a", "ETC", { memo: "x" })],
      [meta("a", "ETC", { issuedAt: "2026-12-01", expiresAt: "2026-11-30" })],
    ]) {
      const res = await upload(file, metadata);
      expect(res.status, JSON.stringify(metadata)).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect(docCount()).toBe(0);
  });

  it("파일이 없거나 11개 이상이면 400", async () => {
    expect((await upload([], [])).status).toBe(400);
    const many = Array.from({ length: 11 }, (_, i) => ({ name: `${i}.txt`, content: sampleFiles.txt(`file ${i}`) }));
    const res = await upload(
      many,
      many.map((_, i) => meta(`${i}`)),
    );
    expect(res.status).toBe(400);
    expect(docCount()).toBe(0);
  });

  it("정의되지 않은 본문 필드와 다른 이름의 파일 칸은 400", async () => {
    const extraField = await upload([{ name: "a.pdf", content: sampleFiles.pdf() }], [meta("a")], (r) =>
      r.field("path", "C:\\Users\\roby\\a.pdf"),
    );
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.details).toEqual({ fields: ["path"] });
    const otherFile = await upload([{ name: "a.pdf", content: sampleFiles.pdf() }], [meta("a")], (r) =>
      r.attach("photo", sampleFiles.png(), "b.png"),
    );
    expect(otherFile.status).toBe(400);
    expect(docCount()).toBe(0);
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const res = await request(t.app.getHttpServer())
      .post(`${URL}?overwrite=1`)
      .set(AUTH)
      .attach("files", sampleFiles.pdf(), "a.pdf")
      .field("metadata", JSON.stringify([meta("a")]));
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["overwrite"] });
    expect(docCount()).toBe(0);
  });

  it("잠금 중이면 423", async () => {
    t.keys.close();
    const res = await upload([{ name: "a.pdf", content: sampleFiles.pdf() }], [meta("a")]);
    expect(res.status).toBe(423);
    expect(docCount()).toBe(0);
  });

  it("세션 토큰이 없으면 401", async () => {
    const res = await request(t.app.getHttpServer())
      .post(URL)
      .attach("files", sampleFiles.pdf(), "a.pdf")
      .field("metadata", JSON.stringify([meta("a")]));
    expect(res.status).toBe(401);
  });
});
