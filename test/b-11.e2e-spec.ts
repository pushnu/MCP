import { randomUUID } from "node:crypto";
import request from "supertest";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";

describe("B-11 보관 문서 휴지통에서 복원", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  async function upload(): Promise<string> {
    const res = await http()
      .post(URL)
      .set(AUTH)
      .attach("files", sampleFiles.pdf("직무교육 안내"), "notice.pdf")
      .field("metadata", JSON.stringify([{ title: "직무교육 안내", docType: "ETC" }]));
    expect(res.status).toBe(201);
    return res.body.results[0].documentId as string;
  }
  const restore = (id: string, body: object = { currentVersion: 1 }) =>
    http().post(`${URL}/${id}/restore`).set(AUTH).send(body);

  it("200이고 명세 예시와 같은 구조이며 기본 목록으로 돌아온다", async () => {
    const id = await upload();
    expect((await http().post(`${URL}/${id}/trash`).set(AUTH).send({ currentVersion: 1 })).status).toBe(200);
    const res = await restore(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ documentId: id, restored: true });
    const list = await http().get(URL).set(AUTH);
    expect(list.body.items).toEqual([expect.objectContaining({ documentId: id, trashedAt: null })]);
    expect((await http().get(`${URL}?inTrash=true`).set(AUTH)).body.items).toEqual([]);
  });

  it("휴지통 밖 문서를 복원해도 200이다", async () => {
    const id = await upload();
    const res = await restore(id);
    expect(res.status).toBe(200);
    expect(res.body.restored).toBe(true);
  });

  it("버전이 다르면 409 STALE_VERSION, 없는 문서는 404", async () => {
    const id = await upload();
    const stale = await restore(id, { currentVersion: 3 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("STALE_VERSION");
    expect((await restore(`DOC_${randomUUID()}`)).status).toBe(404);
  });

  it("currentVersion이 없거나 정의되지 않은 필드는 400", async () => {
    const id = await upload();
    for (const body of [{}, { currentVersion: -1 }, { currentVersion: 1, all: true }]) {
      expect((await restore(id, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("잠금 중이면 423", async () => {
    const id = await upload();
    t.keys.close();
    expect((await restore(id)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await upload();
    expect((await http().post(`${URL}/${id}/restore`).send({ currentVersion: 1 })).status).toBe(401);
  });
});
