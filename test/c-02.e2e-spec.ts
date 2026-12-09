import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { eml } from "./support/files.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/sources";
const PARAGRAPHS = [
  "김로비 님, 12월 직무교육 참가를 안내드립니다.",
  "첨부한 참가자 정보 확인서를 작성해 주세요.",
  "제출 마감: 2026년 12월 4일(금) 오후 6시",
  "교육 일시: 2026년 12월 5일(토) 오후 2시~5시 (한국 시간)",
];

describe("C-02 출처 상세 조회", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const get = (id: string) => http().get(`${URL}/${id}`).set(AUTH);
  async function register(extra: object = {}, text = PARAGRAPHS.join("\n\n")): Promise<string> {
    const res = await http()
      .post(URL)
      .set(AUTH)
      .send({ sourceType: "NOTICE_TEXT", title: "직무교육 참가 안내", text, ...extra });
    expect(res.status).toBe(201);
    return res.body.sourceId as string;
  }
  const rowId = (sourceId: string) =>
    (t.db.conn.prepare("SELECT id FROM sources WHERE public_id = ?").get(sourceId.slice(4)) as { id: number }).id;

  /** 등록 API가 아직 없는 종류(Gmail·ICS)의 출처를 직접 넣는다. */
  function insertSource(sourceType: string, envelope: object): string {
    const uuid = randomUUID();
    const crypto = t.app.get(FieldCrypto);
    const cal = t.db.conn
      .prepare("INSERT INTO calendar_sources(kind, source_key) VALUES (?, ?) RETURNING id")
      .get(sourceType === "ICS" ? "ics" : "mail", randomUUID()) as { id: number };
    const { lastInsertRowid } = t.db.conn
      .prepare(
        "INSERT INTO sources(public_id, source_type, calendar_source_id, metadata_ciphertext, content_hmac, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        uuid,
        sourceType,
        cal.id,
        crypto.sealJson(envelope, `sources|${uuid}|1|metadata`),
        randomBytes(32),
        t.clock.now(),
      );
    t.db.conn
      .prepare("INSERT INTO source_blocks(source_id, block_key, ordinal, text_ciphertext) VALUES (?, 'B01', 1, ?)")
      .run(lastInsertRowid, crypto.seal("본문", `source_blocks|${uuid}|B01|text`));
    return `SRC_${uuid}`;
  }

  /** 출처로 분석 하나를 만든다(C-04가 아직 없다). */
  function insertAnalysis(sourceId: string, createdAt: number): string {
    const src = rowId(sourceId);
    const prev = t.db.conn
      .prepare(
        "INSERT INTO analysis_previews(public_id, source_id, provider, model, purposes, payload_ciphertext, payload_hash, expires_at) VALUES (?, ?, 'fake', 'fake', '[]', x'01', 'h', 0) RETURNING id",
      )
      .get(randomUUID(), src) as { id: number };
    const uuid = randomUUID();
    t.db.conn
      .prepare(
        "INSERT INTO analyses(public_id, source_id, preview_id, time_zone, created_at) VALUES (?, ?, ?, 'Asia/Seoul', ?)",
      )
      .run(uuid, src, prev.id, createdAt);
    return `ANL_${uuid}`;
  }

  it("200이고 명세 예시와 같은 구조다", async () => {
    const id = await register({ sender: "예시교육원 <edu@example.org>", receivedAt: "2026-11-28T09:00:00+09:00" });
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sourceId: id,
      sourceType: "NOTICE_TEXT",
      title: "직무교육 참가 안내",
      sender: { name: "예시교육원", email: "edu@example.org" },
      receivedAt: "2026-11-28T09:00:00+09:00",
      blocks: PARAGRAPHS.map((text, i) => ({ blockId: `B0${i + 1}`, order: i + 1, text })),
      attachments: [],
      gmail: null,
      contentHash: expect.stringMatching(/^hmac:[0-9a-f]{64}$/),
      analysisIds: [],
      createdAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
  });

  it("블록 순서와 원문이 등록 때와 같다", async () => {
    const created = await http()
      .post(URL)
      .set(AUTH)
      .send({ sourceType: "MAIL_TEXT", title: "메일", text: PARAGRAPHS.join("\n\n") });
    const res = await get(created.body.sourceId as string);
    expect(res.body.blocks.map((b: { text: string }) => b.text).join("\n\n")).toBe(PARAGRAPHS.join("\n\n"));
    expect(res.body.contentHash).toBe(created.body.contentHash);
  });

  it("보낸 사람이 없거나 이름·주소만 있으면 나눠서 준다", async () => {
    expect((await get(await register({}, "a"))).body.sender).toBeNull();
    expect((await get(await register({ sender: "예시교육원" }, "b"))).body.sender).toEqual({
      name: "예시교육원",
      email: null,
    });
    expect((await get(await register({ sender: "edu@example.org" }, "c"))).body.sender).toEqual({
      name: null,
      email: "edu@example.org",
    });
  });

  it("EML 첨부 목록을 준다", async () => {
    const res = await http()
      .post(URL)
      .set(AUTH)
      .field("sourceType", "MAIL_FILE")
      .field("title", "메일")
      .attach("file", eml({ text: "본문", attachment: { name: "form.docx", content: "x".repeat(10) } }), "mail.eml");
    const detail = await get(res.body.sourceId as string);
    expect(detail.body.attachments).toEqual([
      {
        attachmentId: expect.stringMatching(/^ATT_[0-9a-f-]{36}$/),
        fileName: "form.docx",
        mimeType: "application/octet-stream",
        sizeBytes: 10,
        imported: false,
      },
    ]);
  });

  it("Gmail 출처면 messageId·threadId를 준다", async () => {
    const id = insertSource("MAIL_GMAIL", {
      title: "메일",
      sender: null,
      receivedAt: null,
      fileName: null,
      mimeType: null,
      gmail: { messageId: "m-1", threadId: "t-1" },
    });
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.body.gmail).toEqual({ messageId: "m-1", threadId: "t-1" });
  });

  it("analysisIds는 만든 순서대로 준다", async () => {
    const id = await register();
    const later = insertAnalysis(id, t.clock.now() + 10);
    const earlier = insertAnalysis(id, t.clock.now());
    expect((await get(id)).body.analysisIds).toEqual([earlier, later]);
  });

  it("블록 하나의 암호문을 다른 블록과 바꾸면 422", async () => {
    const id = await register();
    const c = t.db.conn;
    const rows = c
      .prepare("SELECT block_key, text_ciphertext FROM source_blocks WHERE source_id = ? ORDER BY ordinal")
      .all(rowId(id)) as { block_key: string; text_ciphertext: Buffer }[];
    const update = c.prepare("UPDATE source_blocks SET text_ciphertext = ? WHERE source_id = ? AND block_key = ?");
    update.run(rows[1]!.text_ciphertext, rowId(id), rows[0]!.block_key);
    update.run(rows[0]!.text_ciphertext, rowId(id), rows[1]!.block_key);
    const res = await get(id);
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: { code: "INTEGRITY_FAILED", message: expect.any(String) } });
  });

  it("없는 ID와 ICS 출처는 404", async () => {
    expect((await get(`SRC_${randomUUID()}`)).status).toBe(404);
    expect((await get("DOC_1")).status).toBe(404);
    const ics = insertSource("ICS", { title: "ics", sender: null, receivedAt: null, fileName: null, mimeType: null });
    const res = await get(ics);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const id = await register();
    const res = await http().get(`${URL}/${id}?reveal=true`).set(AUTH);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("잠금 중이면 423", async () => {
    const id = await register();
    t.keys.close();
    expect((await get(id)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await register();
    expect((await http().get(`${URL}/${id}`)).status).toBe(401);
  });
});
