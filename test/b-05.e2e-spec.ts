import request from "supertest";
import { sampleFiles } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/vault/documents";

interface Meta {
  title: string;
  docType: string;
  issuedAt?: string | null;
  expiresAt?: string | null;
  tags?: string[];
}
interface ListBody {
  items: { documentId: string; title: string; updatedAt: string }[];
  nextCursor: string | null;
}

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

describe("B-05 보관 문서 목록 조회", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const get = (query = "") => request(t.app.getHttpServer()).get(`${URL}${query}`).set(AUTH);

  /** B-04로 문서를 등록하고 ID 목록을 돌려준다. */
  async function upload(metas: Meta[], name = "doc"): Promise<string[]> {
    let r = request(t.app.getHttpServer()).post(URL).set(AUTH);
    metas.forEach((m, i) => {
      r = r.attach("files", sampleFiles.pdf(`${name}-${i}-${m.title}`), `${name}-${i}.pdf`);
    });
    const res = await r.field("metadata", JSON.stringify(metas.map((m) => ({ tags: [], ...m }))));
    expect(res.status).toBe(201);
    return (res.body.results as { documentId: string }[]).map((x) => x.documentId);
  }
  const setUpdatedAt = (documentId: string, seconds: number | null) =>
    t.db.conn.prepare("UPDATE documents SET updated_at = ? WHERE public_id = ?").run(seconds, documentId.slice(4));

  /** 커서를 따라 끝까지 읽는다. */
  async function readAll(query: string): Promise<{ ids: string[]; pages: number }> {
    const ids: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await get(`${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      expect(res.status).toBe(200);
      const body = res.body as ListBody;
      ids.push(...body.items.map((i) => i.documentId));
      cursor = body.nextCursor;
      pages++;
    } while (cursor && pages < 50);
    return { ids, pages };
  }

  it("명세 예시와 같은 구조로 200", async () => {
    const [id] = await upload([{ title: "이력서", docType: "RESUME", tags: ["취업"] }]);
    const res = await get("?docType=RESUME&limit=20");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          documentId: id,
          title: "이력서",
          docType: "RESUME",
          fileName: "doc-0.pdf",
          mimeType: "application/pdf",
          currentVersion: 1,
          sizeBytes: sampleFiles.pdf("doc-0-이력서").length,
          issuedAt: null,
          expiresAt: null,
          tags: ["취업"],
          updatedAt: iso(t.clock.now()),
          trashedAt: null,
        },
      ],
      nextCursor: null,
    });
  });

  it("3페이지를 넘겨도 중복·누락이 없다(updated_at이 같은 행 포함)", async () => {
    const ids = [
      ...(await upload(
        Array.from({ length: 10 }, (_, i) => ({ title: `a${i}`, docType: "ETC" })),
        "a",
      )),
      ...(await upload(
        Array.from({ length: 7 }, (_, i) => ({ title: `b${i}`, docType: "ETC" })),
        "b",
      )),
    ];
    // 절반은 같은 시각, 몇 개는 updated_at이 없다(created_at으로 정렬).
    ids.forEach((id, i) => setUpdatedAt(id, i % 5 === 0 ? null : t.clock.now() + (i % 2)));

    const { ids: seen, pages } = await readAll("?limit=5");
    expect(pages).toBe(4);
    expect(new Set(seen).size).toBe(17);
    expect([...seen].sort()).toEqual([...ids].sort());

    const all = (await get("?limit=100")).body as ListBody;
    expect(all.items.map((i) => i.documentId)).toEqual(seen);
  });

  it("최근 수정 순(updated_at 내림차순)이다", async () => {
    const [a, b, c] = await upload(
      [
        { title: "a", docType: "ETC" },
        { title: "b", docType: "ETC" },
        { title: "c", docType: "ETC" },
      ],
      "order",
    );
    setUpdatedAt(a!, t.clock.now() + 50);
    setUpdatedAt(b!, t.clock.now() - 50);
    const body = (await get()).body as ListBody;
    expect(body.items.map((i) => i.documentId)).toEqual([a, c, b]);
  });

  it("docType·expiringBefore로 거른다", async () => {
    const [resume, cert1, cert2] = await upload([
      { title: "이력서", docType: "RESUME", expiresAt: "2026-12-31" },
      { title: "증명서1", docType: "CERTIFICATE", expiresAt: "2026-12-15" },
      { title: "증명서2", docType: "CERTIFICATE", expiresAt: "2027-06-01" },
    ]);
    await upload([{ title: "만료 없음", docType: "CERTIFICATE" }], "noexp");
    const ids = async (q: string) => ((await get(q)).body as ListBody).items.map((i) => i.documentId).sort();
    expect(await ids("?docType=CERTIFICATE&expiringBefore=2027-01-01")).toEqual([cert1].sort());
    expect(await ids("?expiringBefore=2027-01-01")).toEqual([resume, cert1].sort());
    // expires_on < 값이다(같은 날은 넣지 않는다).
    expect(await ids("?expiringBefore=2026-12-15")).toEqual([]);
    expect(await ids("?docType=CERTIFICATE")).toHaveLength(3);
    expect(cert2).toBeDefined();
  });

  it("keyword는 제목·태그를 대소문자 구분 없이 찾고, 뒤쪽 행에만 있어도 찾는다", async () => {
    const targets = await upload(
      [
        { title: "Roby Resume", docType: "RESUME" },
        { title: "증명서", docType: "CERTIFICATE", tags: ["ROBY-tag"] },
      ],
      "target",
    );
    // 찾는 문서보다 최근인 문서 110개. 100개씩 읽으므로 두 번째 묶음까지 가야 찾는다.
    for (let batch = 0; batch < 11; batch++)
      await upload(
        Array.from({ length: 10 }, (_, i) => ({ title: `기타 ${batch}-${i}`, docType: "ETC" })),
        `noise${batch}`,
      );
    const rows = t.db.conn.prepare("SELECT public_id FROM documents").all() as { public_id: string }[];
    for (const r of rows)
      if (!targets.includes(`DOC_${r.public_id}`)) setUpdatedAt(`DOC_${r.public_id}`, t.clock.now() + 100);

    const res = await get("?keyword=roby&limit=5");
    expect(res.status).toBe(200);
    expect((res.body as ListBody).items.map((i) => i.documentId).sort()).toEqual([...targets].sort());
    expect(res.body.nextCursor).toBeNull();
  });

  it("keyword 결과도 커서로 넘긴다", async () => {
    await upload(
      Array.from({ length: 7 }, (_, i) => ({ title: i % 2 === 0 ? `과제 ${i}` : `기타 ${i}`, docType: "ASSIGNMENT" })),
    );
    const { ids, pages } = await readAll("?keyword=과제&limit=2");
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(pages).toBe(2);
  });

  it("다른 필터에 쓴 커서는 400", async () => {
    await upload(Array.from({ length: 3 }, (_, i) => ({ title: `${i}`, docType: "RESUME" })));
    const first = (await get("?docType=RESUME&limit=1")).body as ListBody;
    expect(first.nextCursor).not.toBeNull();
    const cursor = encodeURIComponent(first.nextCursor!);
    expect((await get(`?docType=RESUME&limit=1&cursor=${cursor}`)).status).toBe(200);
    // limit은 바꿔도 된다.
    expect((await get(`?docType=RESUME&limit=2&cursor=${cursor}`)).status).toBe(200);
    for (const q of [
      `?docType=ETC&limit=1&cursor=${cursor}`,
      `?keyword=x&docType=RESUME&cursor=${cursor}`,
      "?cursor=abc",
    ]) {
      const res = await get(q);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR", details: { fields: ["cursor"] } });
    }
  });

  it("허용하지 않은 값은 400", async () => {
    for (const q of [
      "?docType=PASSPORT",
      "?limit=0",
      "?limit=101",
      "?limit=a",
      "?expiringBefore=2026-02-30",
      "?keyword=",
    ]) {
      const res = await get(q);
      expect(res.status, q).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("결과가 없으면 빈 배열과 null 커서", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], nextCursor: null });
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const res = await get("?sort=title");
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["sort"] });
  });

  it("잠금 중이면 423", async () => {
    t.keys.close();
    const res = await get();
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe("VAULT_LOCKED");
  });

  it("세션 토큰이 없으면 401", async () => {
    expect((await request(t.app.getHttpServer()).get(URL)).status).toBe(401);
  });
});
