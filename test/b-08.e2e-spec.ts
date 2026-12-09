import { randomUUID } from "node:crypto";
import request from "supertest";
import { AfterCommit } from "../src/core/after-commit.js";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";

describe("B-08 보관 문서 삭제", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  async function upload(content = "resume v1"): Promise<string> {
    const res = await http()
      .post(URL)
      .set(AUTH)
      .attach("files", sampleFiles.pdf(content), "resume.pdf")
      .field("metadata", JSON.stringify([{ title: "이력서", docType: "RESUME" }]));
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }
  const addVersion = (id: string, currentVersion: number) =>
    http()
      .post(`${URL}/${id}/versions`)
      .set(AUTH)
      .attach("file", sampleFiles.pdf(`v${currentVersion + 1}`), "v.pdf")
      .field("currentVersion", String(currentVersion));
  const remove = (id: string, query: Record<string, string | number> = { currentVersion: 1 }) =>
    http().delete(`${URL}/${id}`).query(query).set(AUTH);
  const count = (sql: string, ...params: unknown[]) => (t.db.conn.prepare(sql).get(...params) as { n: number }).n;

  /** 문서를 고정한 승인 하나와, 있으면 그 승인의 작업 하나를 만든다. */
  function insertApproval(documentId: string, status = "APPROVED", operation?: string): string {
    const uuid = randomUUID();
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'DOCUMENT_DRAFT', ?, x'01', 'h', ?, ?)`,
      )
      .run(uuid, status, status === "PENDING" ? null : t.clock.now(), t.clock.now() + 1800);
    t.db.conn
      .prepare(
        "INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision) VALUES (?, 'DOCUMENT', ?, 1)",
      )
      .run(lastInsertRowid, documentId);
    if (operation)
      t.db.conn
        .prepare(
          `INSERT INTO operations(operation_id, approval_id, action_type, status, finished_at)
           VALUES (?, ?, 'DOCUMENT_DRAFT', ?, ?)`,
        )
        .run(randomUUID(), lastInsertRowid, operation, operation === "RUNNING" ? null : t.clock.now());
    return `APR_${uuid}`;
  }

  it("200이고 명세 예시와 같은 구조다", async () => {
    const id = await upload();
    const res = await remove(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ documentId: id, deleted: true, deletedVersions: 1, invalidatedApprovals: [] });
  });

  it("삭제 후 documents·document_versions에 행이 없다", async () => {
    const id = await upload();
    const other = await upload("other");
    expect((await addVersion(id, 1)).status).toBe(201);
    expect((await addVersion(id, 2)).status).toBe(201);
    const rowId = (t.db.conn.prepare("SELECT id FROM documents WHERE public_id = ?").get(id.slice(4)) as { id: number })
      .id;
    const res = await remove(id, { currentVersion: 3 });
    expect(res.body.deletedVersions).toBe(3);
    expect(count("SELECT count(*) AS n FROM documents WHERE id = ?", rowId)).toBe(0);
    expect(count("SELECT count(*) AS n FROM document_versions WHERE document_id = ?", rowId)).toBe(0);
    // 다른 문서는 남는다.
    expect(count("SELECT count(*) AS n FROM documents WHERE public_id = ?", other.slice(4))).toBe(1);
    expect((await http().get(`${URL}/${id}`).set(AUTH)).status).toBe(404);
  });

  it("이 문서를 출처로 한 개인정보 값은 남고 출처만 null", async () => {
    const id = await upload();
    const saved = await http()
      .put("/api/profile/fields")
      .set(AUTH)
      .send({ items: [{ fieldId: null, key: "NAME", category: "BASIC", value: "김로비", sourceDocumentId: id }] });
    expect(saved.status).toBe(200);
    expect((await remove(id)).status).toBe(200);
    const fields = await http().get("/api/profile/fields?reveal=true").set(AUTH);
    expect(fields.body.items).toEqual([
      expect.objectContaining({ fieldId: "NAME", value: "김로비", sourceDocumentId: null }),
    ]);
  });

  it("삭제 후 같은 파일을 다시 올리면 documentId가 이전과 다르다", async () => {
    const id = await upload();
    expect((await remove(id)).status).toBe(200);
    const again = await upload();
    expect(again).not.toBe(id);
  });

  it("이 문서를 고정한 승인은 INVALIDATED", async () => {
    const id = await upload();
    const pending = insertApproval(id, "PENDING");
    const approved = insertApproval(id, "APPROVED");
    const done = insertApproval(id, "COMPLETED", "SUCCEEDED");
    const res = await remove(id);
    expect([...(res.body.invalidatedApprovals as string[])].sort()).toEqual([pending, approved].sort());
    const status = (apr: string) =>
      (t.db.conn.prepare("SELECT status FROM approvals WHERE public_id = ?").get(apr.slice(4)) as { status: string })
        .status;
    expect([status(pending), status(approved), status(done)]).toEqual(["INVALIDATED", "INVALIDATED", "COMPLETED"]);
  });

  it("실행 중인 작업이 고정한 문서는 409 DOCUMENT_IN_USE이고 지우지 않는다", async () => {
    const id = await upload();
    const running = insertApproval(id, "IN_USE", "RUNNING");
    const res = await remove(id);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: { code: "DOCUMENT_IN_USE", message: expect.any(String) } });
    expect(count("SELECT count(*) AS n FROM documents WHERE public_id = ?", id.slice(4))).toBe(1);
    expect(
      (
        t.db.conn.prepare("SELECT status FROM approvals WHERE public_id = ?").get(running.slice(4)) as {
          status: string;
        }
      ).status,
    ).toBe("IN_USE");
  });

  it("커밋 뒤 누락 재계산(recheckOpen)을 부른다", async () => {
    const id = await upload();
    const recheck = vi.fn(() => expect(t.db.conn.inTransaction).toBe(false));
    t.app.get(AfterCommit).register("recheckOpen", recheck);
    expect((await remove(id)).status).toBe(200);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("currentVersion이 다르면 409 STALE_VERSION", async () => {
    const id = await upload();
    const res = await remove(id, { currentVersion: 2 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_VERSION");
    expect(count("SELECT count(*) AS n FROM documents WHERE public_id = ?", id.slice(4))).toBe(1);
  });

  it("없는 문서는 404", async () => {
    expect((await remove(`DOC_${randomUUID()}`)).status).toBe(404);
    expect((await remove("APR_1")).status).toBe(404);
  });

  it("currentVersion이 없거나 형식이 틀리거나 정의되지 않은 쿼리·본문은 400", async () => {
    const id = await upload();
    const queries: Record<string, string | number>[] = [
      {},
      { currentVersion: 0 },
      { currentVersion: "abc" },
      { currentVersion: 1, force: 1 },
    ];
    for (const query of queries) {
      const res = await remove(id, query);
      expect(res.status, JSON.stringify(query)).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    const body = await remove(id).send({ reason: "x" });
    expect(body.status).toBe(400);
    expect(count("SELECT count(*) AS n FROM documents WHERE public_id = ?", id.slice(4))).toBe(1);
  });

  it("잠금 중이면 423", async () => {
    const id = await upload();
    t.keys.close();
    expect((await remove(id)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await upload();
    expect((await http().delete(`${URL}/${id}?currentVersion=1`)).status).toBe(401);
  });
});
