import { randomUUID } from "node:crypto";
import request from "supertest";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";
const iso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

describe("B-10 보관 문서 휴지통으로 옮기기", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  async function upload(content = "직무교육 안내", docType = "ETC"): Promise<string> {
    const res = await http()
      .post(URL)
      .set(AUTH)
      .attach("files", sampleFiles.pdf(content), "notice.pdf")
      .field("metadata", JSON.stringify([{ title: "직무교육 안내", docType }]));
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }
  const trash = (id: string, body: object = { currentVersion: 1 }) =>
    http().post(`${URL}/${id}/trash`).set(AUTH).send(body);
  const listIds = async (query = "") =>
    (
      (await http().get(`${URL}${query}`).set(AUTH)).body.items as { documentId: string; trashedAt: string | null }[]
    ).map((i) => [i.documentId, i.trashedAt] as const);

  /** 문서를 고정한 승인 하나와, 있으면 그 승인의 작업 하나를 만든다. */
  function insertApproval(documentId: string, operation?: string): string {
    const uuid = randomUUID();
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'DOCUMENT_DRAFT', 'APPROVED', x'01', 'h', ?, ?)`,
      )
      .run(uuid, t.clock.now(), t.clock.now() + 1800);
    t.db.conn
      .prepare(
        "INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision) VALUES (?, 'DOCUMENT', ?, 1)",
      )
      .run(lastInsertRowid, documentId);
    if (operation)
      t.db.conn
        .prepare(
          `INSERT INTO operations(operation_id, approval_id, action_type, status, finished_at)
           VALUES (?, ?, 'DOCUMENT_DRAFT', ?, NULL)`,
        )
        .run(randomUUID(), lastInsertRowid, operation);
    return `APR_${uuid}`;
  }

  it("200이고 명세 예시와 같은 구조다", async () => {
    const id = await upload();
    const res = await trash(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ documentId: id, trashedAt: iso(t.clock.now()), invalidatedApprovals: [] });
  });

  it("옮긴 문서는 기본 목록에서 빠지고 inTrash=true 목록에 trashedAt과 함께 있다", async () => {
    const kept = await upload("kept");
    const id = await upload("trashed");
    expect((await trash(id)).status).toBe(200);
    expect(await listIds()).toEqual([[kept, null]]);
    expect(await listIds("?inTrash=true")).toEqual([[id, iso(t.clock.now())]]);
    expect(await listIds("?inTrash=false")).toEqual([[kept, null]]);
    const detail = await http().get(`${URL}/${id}`).set(AUTH);
    expect(detail.body.trashedAt).toBe(iso(t.clock.now()));
  });

  it("두 번 옮겨도 처음 시각을 돌려준다", async () => {
    const id = await upload();
    const first = (await trash(id)).body.trashedAt as string;
    t.clock.value += 60;
    const again = await trash(id);
    expect(again.status).toBe(200);
    expect(again.body.trashedAt).toBe(first);
  });

  it("이 문서를 고정한 승인을 무효로 하고, 실행 중인 작업이 있으면 409 DOCUMENT_IN_USE", async () => {
    const id = await upload();
    const approval = insertApproval(id);
    expect((await trash(id)).body.invalidatedApprovals).toEqual([approval]);

    const busy = await upload("busy");
    insertApproval(busy, "RUNNING");
    const res = await trash(busy);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DOCUMENT_IN_USE");
  });

  it("휴지통 문서는 같은 파일 확인에서 빠져 다시 올리면 새 문서가 된다", async () => {
    const id = await upload("same");
    await trash(id);
    const again = await upload("same");
    expect(again).not.toBe(id);
  });

  it("휴지통 문서에는 새 버전을 올릴 수 없고(409 DOCUMENT_IN_TRASH) 영구 삭제는 된다", async () => {
    const id = await upload();
    await trash(id);
    const version = await http()
      .post(`${URL}/${id}/versions`)
      .set(AUTH)
      .attach("file", sampleFiles.pdf("v2"), "v.pdf")
      .field("currentVersion", "1");
    expect(version.status).toBe(409);
    expect(version.body.error.code).toBe("DOCUMENT_IN_TRASH");
    const removed = await http().delete(`${URL}/${id}`).query({ currentVersion: 1 }).set(AUTH);
    expect(removed.status).toBe(200);
  });

  it("버전이 다르면 409 STALE_VERSION, 없는 문서는 404", async () => {
    const id = await upload();
    const stale = await trash(id, { currentVersion: 2 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("STALE_VERSION");
    expect((await trash(`DOC_${randomUUID()}`)).status).toBe(404);
  });

  it("currentVersion이 없거나 형식이 틀리거나 정의되지 않은 필드·쿼리는 400", async () => {
    const id = await upload();
    for (const body of [{}, { currentVersion: 0 }, { currentVersion: "1" }, { currentVersion: 1, force: true }]) {
      const res = await trash(id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await http().get(`${URL}?inTrash=maybe`).set(AUTH)).status).toBe(400);
    expect((await http().post(`${URL}/${id}/trash?x=1`).set(AUTH).send({ currentVersion: 1 })).status).toBe(400);
  });

  it("잠금 중이면 423", async () => {
    const id = await upload();
    t.keys.close();
    expect((await trash(id)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await upload();
    expect((await http().post(`${URL}/${id}/trash`).send({ currentVersion: 1 })).status).toBe(401);
  });
});
