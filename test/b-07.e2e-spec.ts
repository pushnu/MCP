import { randomUUID } from "node:crypto";
import request from "supertest";
import { ApprovalInvalidator } from "../src/approval/approval-invalidator.js";
import { AfterCommit } from "../src/core/after-commit.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";

interface DocRow {
  id: number;
  current_version: number;
  file_ciphertext: Buffer;
  metadata_ciphertext: Buffer;
  issued_on: string | null;
  expires_on: string | null;
  size_bytes: number;
  updated_at: number;
}

describe("B-07 보관 문서 새 버전 등록", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  async function upload(docType = "RESUME", extra: object = {}, content = "resume v1"): Promise<string> {
    const res = await request(t.app.getHttpServer())
      .post(URL)
      .set(AUTH)
      .attach("files", sampleFiles.pdf(content), "resume.pdf")
      .field("metadata", JSON.stringify([{ title: "이력서", docType, tags: ["취업"], ...extra }]));
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }
  const addVersion = (
    id: string,
    fields: Record<string, string | number>,
    file: { content: Buffer; name: string } | null = { content: sampleFiles.pdf("resume v2"), name: "resume-v2.pdf" },
  ) => {
    let r = request(t.app.getHttpServer()).post(`${URL}/${id}/versions`).set(AUTH);
    if (file) r = r.attach("file", file.content, file.name);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
    return r;
  };
  const row = (id: string) =>
    t.db.conn.prepare("SELECT * FROM documents WHERE public_id = ?").get(id.slice(4)) as DocRow;
  const versionRows = (docRowId: number) =>
    t.db.conn
      .prepare("SELECT * FROM document_versions WHERE document_id = ? ORDER BY version")
      .all(docRowId) as (DocRow & {
      version: number;
      created_at: number;
    })[];

  function insertApproval(status: string, documentId: string): string {
    const uuid = randomUUID();
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'DOCUMENT_DRAFT', ?, x'01', 'h', ?, ?)`,
      )
      .run(uuid, status, status === "PENDING" ? null : t.clock.now(), t.clock.now() + 1800);
    t.db.conn
      .prepare(
        `INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision) VALUES (?, 'DOCUMENT', ?, 1)`,
      )
      .run(lastInsertRowid, documentId);
    return `APR_${uuid}`;
  }

  /** docType 문서를 요구하는 양식으로 D-02를 실행한 분석을 만든다. */
  function insertCheckedAnalysis(docType: string): string {
    const c = t.db.conn;
    const cal = c
      .prepare("INSERT INTO calendar_sources(kind, source_key) VALUES ('mail', ?) RETURNING id")
      .get(randomUUID()) as {
      id: number;
    };
    const src = c
      .prepare(
        "INSERT INTO sources(public_id, source_type, calendar_source_id, metadata_ciphertext, content_hmac) VALUES (?, 'MAIL_TEXT', ?, x'01', randomblob(32)) RETURNING id",
      )
      .get(randomUUID(), cal.id) as { id: number };
    const prev = c
      .prepare(
        "INSERT INTO analysis_previews(public_id, source_id, provider, model, purposes, payload_ciphertext, payload_hash, expires_at) VALUES (?, ?, 'fake', 'fake', '[]', x'01', 'h', 0) RETURNING id",
      )
      .get(randomUUID(), src.id) as { id: number };
    const tpl = c
      .prepare("INSERT INTO form_templates(code, version, title) VALUES (?, 1, '시험 양식') RETURNING id")
      .get(`T_${randomUUID()}`) as { id: number };
    c.prepare(
      "INSERT INTO form_requirements(template_id, target_key, document_type_code) VALUES (?, 'attachment', ?)",
    ).run(tpl.id, docType);
    const uuid = randomUUID();
    const an = c
      .prepare(
        "INSERT INTO analyses(public_id, source_id, preview_id, time_zone, template_id) VALUES (?, ?, ?, 'Asia/Seoul', ?) RETURNING id",
      )
      .get(uuid, src.id, prev.id, tpl.id) as { id: number };
    c.prepare(
      "INSERT INTO preparation_checks(public_id, analysis_id, template_id, scope_json, notify) VALUES (?, ?, ?, '{}', 0)",
    ).run(randomUUID(), an.id, tpl.id);
    return `ANL_${uuid}`;
  }

  it("201이고 명세 예시와 같은 구조다", async () => {
    const id = await upload();
    const res = await addVersion(id, { currentVersion: 1, note: "경력 추가" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      documentId: id,
      version: 2,
      previousVersion: 1,
      invalidatedApprovals: [],
      affectedAnalyses: [],
    });
    const detail = await request(t.app.getHttpServer()).get(`${URL}/${id}?verify=true`).set(AUTH);
    expect(detail.body).toMatchObject({
      title: "이력서",
      tags: ["취업"],
      fileName: "resume-v2.pdf",
      currentVersion: 2,
      integrity: "OK",
      versions: [
        { version: 1, note: null },
        { version: 2, note: "경력 추가" },
      ],
    });
  });

  it("교체 후 이전 버전의 암호문이 이전 AAD로 열린다", async () => {
    const id = await upload();
    const before = row(id);
    t.clock.value += 60;
    expect((await addVersion(id, { currentVersion: 1 })).status).toBe(201);

    const [old] = versionRows(before.id);
    expect(old).toMatchObject({ version: 1, size_bytes: before.size_bytes, created_at: before.updated_at });
    // 다시 암호화하지 않고 그대로 옮긴다.
    expect(old!.file_ciphertext.equals(before.file_ciphertext)).toBe(true);
    const crypto = t.app.get(FieldCrypto);
    expect(crypto.open(old!.file_ciphertext, `documents|${id.slice(4)}|1|file`).toString()).toBe(
      sampleFiles.pdf("resume v1").toString(),
    );
    expect(() => crypto.open(old!.file_ciphertext, `documents|${id.slice(4)}|2|file`)).toThrow();
    const now = row(id);
    expect(now.current_version).toBe(2);
    expect(now.updated_at).toBe(t.clock.now());
    expect(crypto.open(now.file_ciphertext, `documents|${id.slice(4)}|2|file`).toString()).toBe(
      sampleFiles.pdf("resume v2").toString(),
    );
  });

  it("발급일·만료일을 보내지 않으면 null로 바꾼다", async () => {
    const id = await upload("CERTIFICATE", { issuedAt: "2025-01-01", expiresAt: "2026-01-01" });
    expect((await addVersion(id, { currentVersion: 1, issuedAt: "2026-02-01", expiresAt: "2027-02-01" })).status).toBe(
      201,
    );
    expect(row(id)).toMatchObject({ issued_on: "2026-02-01", expires_on: "2027-02-01" });
    expect(
      (await addVersion(id, { currentVersion: 2 }, { content: sampleFiles.pdf("v3"), name: "v3.pdf" })).status,
    ).toBe(201);
    expect(row(id)).toMatchObject({ issued_on: null, expires_on: null });
    // 옮긴 이전 버전에는 원래 날짜가 남는다.
    expect(versionRows(row(id).id).map((v) => [v.version, v.issued_on, v.expires_on])).toEqual([
      [1, "2025-01-01", "2026-01-01"],
      [2, "2026-02-01", "2027-02-01"],
    ]);
  });

  it("같은 currentVersion으로 동시에 두 번 보내면 201 하나, 409 하나", async () => {
    const id = await upload();
    const results = await Promise.all([
      addVersion(id, { currentVersion: 1 }, { content: sampleFiles.pdf("a"), name: "a.pdf" }),
      addVersion(id, { currentVersion: 1 }, { content: sampleFiles.pdf("b"), name: "b.pdf" }),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe("STALE_VERSION");
    expect(row(id).current_version).toBe(2);
    expect(versionRows(row(id).id)).toHaveLength(1);
  });

  it("저장 중 오류가 나면 이전 버전이 현재 버전으로 남는다", async () => {
    const id = await upload();
    const before = row(id);
    vi.spyOn(t.app.get(ApprovalInvalidator), "invalidate").mockImplementation(() => {
      throw new Error("boom");
    });
    const res = await addVersion(id, { currentVersion: 1 });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: "INTERNAL_ERROR", message: expect.any(String) } });
    expect(row(id)).toEqual(before);
    expect(versionRows(before.id)).toEqual([]);
  });

  it("이전 버전을 고정한 승인은 INVALIDATED", async () => {
    const id = await upload();
    // 내용이 같으면 중복으로 같은 문서가 돌아오므로 다른 파일을 올린다.
    const other = await upload("ETC", {}, "other file");
    const pending = insertApproval("PENDING", id);
    const approved = insertApproval("APPROVED", id);
    const completed = insertApproval("COMPLETED", id);
    const unrelated = insertApproval("APPROVED", other);
    const res = await addVersion(id, { currentVersion: 1 });
    expect([...(res.body.invalidatedApprovals as string[])].sort()).toEqual([pending, approved].sort());
    const status = (apr: string) =>
      (t.db.conn.prepare("SELECT status FROM approvals WHERE public_id = ?").get(apr.slice(4)) as { status: string })
        .status;
    expect([status(pending), status(approved), status(completed), status(unrelated)]).toEqual([
      "INVALIDATED",
      "INVALIDATED",
      "COMPLETED",
      "APPROVED",
    ]);
  });

  it("이 문서 종류를 요구하는 양식으로 준비 상태를 확인한 분석을 알려 준다", async () => {
    const id = await upload("RESUME");
    const resumeAnalysis = insertCheckedAnalysis("RESUME");
    insertCheckedAnalysis("TRANSCRIPT");
    const res = await addVersion(id, { currentVersion: 1 });
    expect(res.body.affectedAnalyses).toEqual([resumeAnalysis]);
  });

  it("커밋 뒤 누락 재계산(recheckOpen)을 부른다", async () => {
    const id = await upload();
    const recheck = vi.fn(() => expect(t.db.conn.inTransaction).toBe(false));
    t.app.get(AfterCommit).register("recheckOpen", recheck);
    expect((await addVersion(id, { currentVersion: 1 })).status).toBe(201);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("currentVersion이 다르면 409 STALE_VERSION", async () => {
    const id = await upload();
    const res = await addVersion(id, { currentVersion: 2 });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: { code: "STALE_VERSION", message: expect.any(String) } });
    expect(row(id).current_version).toBe(1);
  });

  it("없는 문서는 404", async () => {
    const res = await addVersion(`DOC_${randomUUID()}`, { currentVersion: 1 });
    expect(res.status).toBe(404);
    expect((await addVersion("SRC_1", { currentVersion: 1 })).status).toBe(404);
  });

  it("지원하지 않거나 확장자와 다른 파일은 415, 20MB 초과는 413", async () => {
    const id = await upload();
    const bmp = await addVersion(id, { currentVersion: 1 }, { content: sampleFiles.bmp(), name: "a.bmp" });
    expect(bmp.status).toBe(415);
    expect(bmp.body.error.code).toBe("UNSUPPORTED_FILE_TYPE");
    const fake = await addVersion(id, { currentVersion: 1 }, { content: sampleFiles.png(), name: "a.pdf" });
    expect(fake.status).toBe(415);
    const big = await addVersion(
      id,
      { currentVersion: 1 },
      { content: Buffer.concat([sampleFiles.pdf(), Buffer.alloc(20 * 1024 * 1024)]), name: "big.pdf" },
    );
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe("FILE_TOO_LARGE");
    expect(row(id).current_version).toBe(1);
  });

  it("파일·currentVersion이 없거나 형식이 틀리면 400", async () => {
    const id = await upload();
    for (const [fields, file] of [
      [{ currentVersion: 1 }, null],
      [{}, undefined],
      [{ currentVersion: 0 }, undefined],
      [{ currentVersion: "abc" }, undefined],
      [{ currentVersion: 1, issuedAt: "2026-02-30" }, undefined],
      [{ currentVersion: 1, note: "x".repeat(201) }, undefined],
      [{ currentVersion: 1, issuedAt: "2027-01-01", expiresAt: "2026-01-01" }, undefined],
    ] as [Record<string, string | number>, null | undefined][]) {
      const res = await addVersion(id, fields, file);
      expect(res.status, JSON.stringify(fields)).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect(row(id).current_version).toBe(1);
  });

  it("정의되지 않은 본문 필드·쿼리, 파일 두 개는 400", async () => {
    const id = await upload();
    const field = await addVersion(id, { currentVersion: 1, title: "새 제목" });
    expect(field.status).toBe(400);
    expect(field.body.error.details).toEqual({ fields: ["title"] });
    const query = await request(t.app.getHttpServer())
      .post(`${URL}/${id}/versions?force=1`)
      .set(AUTH)
      .attach("file", sampleFiles.pdf("x"), "x.pdf")
      .field("currentVersion", "1");
    expect(query.status).toBe(400);
    const two = await request(t.app.getHttpServer())
      .post(`${URL}/${id}/versions`)
      .set(AUTH)
      .attach("file", sampleFiles.pdf("x"), "x.pdf")
      .attach("file", sampleFiles.pdf("y"), "y.pdf")
      .field("currentVersion", "1");
    expect(two.status).toBe(400);
    expect(row(id).current_version).toBe(1);
  });

  it("잠금 중이면 423", async () => {
    const id = await upload();
    t.keys.close();
    expect((await addVersion(id, { currentVersion: 1 })).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await upload();
    const res = await request(t.app.getHttpServer())
      .post(`${URL}/${id}/versions`)
      .attach("file", sampleFiles.pdf("x"), "x.pdf")
      .field("currentVersion", "1");
    expect(res.status).toBe(401);
  });
});
