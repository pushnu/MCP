import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";
const iso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

describe("B-06 보관 문서 상세 조회", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const get = (id: string, query = "") => request(t.app.getHttpServer()).get(`${URL}/${id}${query}`).set(AUTH);

  async function upload(name = "resume.pdf", content = sampleFiles.pdf(), extra: object = {}): Promise<string> {
    const res = await request(t.app.getHttpServer())
      .post(URL)
      .set(AUTH)
      .attach("files", content, name)
      .field("metadata", JSON.stringify([{ title: "이력서", docType: "RESUME", tags: ["취업"], ...extra }]));
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }

  /** B-07을 거치지 않고 새 버전을 올린 상태를 만든다(현재 행을 document_versions로 옮기고 바꾼다). */
  function addVersion(documentId: string, content: Buffer, envelope: object): void {
    const uuid = documentId.slice(4);
    const crypto = t.app.get(FieldCrypto);
    const row = t.db.conn.prepare("SELECT * FROM documents WHERE public_id = ?").get(uuid) as {
      id: number;
      current_version: number;
      file_ciphertext: Buffer;
      metadata_ciphertext: Buffer;
      content_hmac: Buffer;
      size_bytes: number;
      issued_on: string | null;
      expires_on: string | null;
      created_at: number;
      updated_at: number | null;
    };
    t.db.conn
      .prepare(
        `INSERT INTO document_versions(document_id, version, file_ciphertext, metadata_ciphertext, content_hmac, size_bytes,
                                       issued_on, expires_on, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.current_version,
        row.file_ciphertext,
        row.metadata_ciphertext,
        row.content_hmac,
        row.size_bytes,
        row.issued_on,
        row.expires_on,
        row.updated_at ?? row.created_at,
      );
    const v = row.current_version + 1;
    t.db.conn
      .prepare(
        `UPDATE documents SET file_ciphertext = ?, metadata_ciphertext = ?, current_version = ?, size_bytes = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        crypto.seal(content, `documents|${uuid}|${v}|file`),
        crypto.sealJson(envelope, `documents|${uuid}|${v}|metadata`),
        v,
        content.length,
        t.clock.now(),
        row.id,
      );
  }

  it("명세 예시와 같은 구조로 200이고 기본은 NOT_CHECKED", async () => {
    const id = await upload();
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      documentId: id,
      title: "이력서",
      docType: "RESUME",
      fileName: "resume.pdf",
      mimeType: "application/pdf",
      currentVersion: 1,
      issuedAt: null,
      expiresAt: null,
      tags: ["취업"],
      integrity: "NOT_CHECKED",
      versions: [{ version: 1, sizeBytes: sampleFiles.pdf().length, note: null, createdAt: iso(t.clock.now()) }],
      linkedProfileFieldIds: [],
      createdAt: iso(t.clock.now()),
      updatedAt: iso(t.clock.now()),
      trashedAt: null,
    });
  });

  it("버전 2개의 이력이 순서대로 나온다", async () => {
    const id = await upload();
    const created = t.clock.now();
    t.clock.value += 86_400;
    const v2 = sampleFiles.pdf("resume v2 with career");
    addVersion(id, v2, {
      fileName: "resume-v2.pdf",
      mimeType: "application/pdf",
      title: "이력서(경력 추가)",
      tags: ["취업"],
      note: "경력 추가",
    });
    const res = await get(id, "?verify=true");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      title: "이력서(경력 추가)",
      fileName: "resume-v2.pdf",
      currentVersion: 2,
      integrity: "OK",
      versions: [
        { version: 1, sizeBytes: sampleFiles.pdf().length, note: null, createdAt: iso(created) },
        { version: 2, sizeBytes: v2.length, note: "경력 추가", createdAt: iso(t.clock.now()) },
      ],
      createdAt: iso(created),
      updatedAt: iso(t.clock.now()),
    });
  });

  it("파일 암호문 1바이트를 바꾸면 verify=true는 FAILED, verify=false는 NOT_CHECKED", async () => {
    const id = await upload();
    expect((await get(id, "?verify=true")).body.integrity).toBe("OK");
    const { file_ciphertext: blob } = t.db.conn
      .prepare("SELECT file_ciphertext FROM documents WHERE public_id = ?")
      .get(id.slice(4)) as { file_ciphertext: Buffer };
    const changed = Buffer.from(blob);
    changed[changed.length - 1] = changed[changed.length - 1]! ^ 1;
    t.db.conn.prepare("UPDATE documents SET file_ciphertext = ? WHERE public_id = ?").run(changed, id.slice(4));

    const verified = await get(id, "?verify=true");
    expect(verified.status).toBe(200);
    expect(verified.body.integrity).toBe("FAILED");
    expect((await get(id, "?verify=false")).body.integrity).toBe("NOT_CHECKED");
    expect((await get(id)).body.integrity).toBe("NOT_CHECKED");
  });

  it("metadata를 열 수 없으면 422", async () => {
    const id = await upload();
    const other = await upload("other.pdf", sampleFiles.pdf("other"));
    t.db.conn
      .prepare(
        "UPDATE documents SET metadata_ciphertext = (SELECT metadata_ciphertext FROM documents WHERE public_id = ?) WHERE public_id = ?",
      )
      .run(other.slice(4), id.slice(4));
    const res = await get(id);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INTEGRITY_FAILED");
  });

  it("이 문서를 근거로 한 개인정보 항목을 보여 준다", async () => {
    const id = await upload("id.png", sampleFiles.png(), { docType: "ID_CARD", title: "신분증" });
    const save = await request(t.app.getHttpServer())
      .put("/api/profile/fields")
      .set(AUTH)
      .send({
        items: [
          { key: "NAME", category: "BASIC", value: "김로비", sourceDocumentId: id },
          { key: "BIRTH_DATE", category: "BASIC", value: "2003-04-05", sourceDocumentId: id },
          { key: "PHONE", category: "CONTACT", value: "010-1234-5678" },
        ],
      });
    expect(save.status).toBe(200);
    expect((await get(id)).body.linkedProfileFieldIds).toEqual(["NAME", "BIRTH_DATE"]);
  });

  it("없는 ID, 다른 접두어 ID는 404", async () => {
    const id = await upload();
    for (const bad of ["DOC_7f3a1c52-8d0e-4b6a-9c41-2e5f80a7d913", `SRC_${id.slice(4)}`, id.slice(4), "DOC001", "1"]) {
      const res = await get(bad);
      expect(res.status, bad).toBe(404);
      expect(res.body).toEqual({ error: { code: "NOT_FOUND", message: expect.any(String) } });
    }
  });

  it("verify에 true·false가 아닌 값은 400", async () => {
    const id = await upload();
    const res = await get(id, "?verify=yes");
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["verify"] });
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const id = await upload();
    const res = await get(id, "?download=1");
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["download"] });
  });

  it("잠금 중이면 423", async () => {
    const id = await upload();
    t.keys.close();
    expect((await get(id)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await upload();
    expect((await request(t.app.getHttpServer()).get(`${URL}/${id}`)).status).toBe(401);
  });
});
