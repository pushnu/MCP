import { createHash, randomUUID } from "node:crypto";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { eml } from "./support/files.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const NOTICE = [
  "To: roby@example.com",
  "김로비 님, 12월 직무교육 참가를 안내드립니다.",
  "제출 마감: 2026년 12월 4일(금) 오후 6시",
  "--\n예시교육원 운영팀",
].join("\n\n");

describe("C-03 외부 AI 전송 내용 미리보기", () => {
  let t: TestApp;
  let ai: FakeAnalysisProvider;

  beforeEach(async () => {
    ai = new FakeAnalysisProvider();
    t = await createTestApp({ imports: [fakeAiModule(ai)] });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  async function register(text = NOTICE, title = "직무교육 참가 안내"): Promise<string> {
    const res = await http().post("/api/sources").set(AUTH).send({ sourceType: "MAIL_TEXT", title, text });
    expect(res.status).toBe(201);
    return res.body.sourceId as string;
  }
  const preview = (sourceId: string, body: object = { purposes: ["REQUIREMENTS", "EVENTS"] }) =>
    http().post(`/api/sources/${sourceId}/analysis-preview`).set(AUTH).send(body);
  async function saveProfile(items: { key: string; category: string; value: string }[]): Promise<void> {
    const res = await http()
      .put("/api/profile/fields")
      .set(AUTH)
      .send({ items: items.map((i) => ({ fieldId: null, ...i })) });
    expect(res.status).toBe(200);
  }

  it("200이고 명세 예시와 같은 구조다", async () => {
    const id = await register();
    const res = await preview(id, { purposes: ["REQUIREMENTS", "EVENTS"], selectedBlockIds: null, redact: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      previewId: expect.stringMatching(/^PRV_[0-9a-f-]{36}$/),
      provider: "fake-ai",
      model: "fake-model-1",
      payload: {
        blocks: [
          { blockId: "B02", text: "김로비 님, 12월 직무교육 참가를 안내드립니다." },
          { blockId: "B03", text: "제출 마감: 2026년 12월 4일(금) 오후 6시" },
        ],
      },
      redactions: [],
      excluded: { signature: true, recipients: true, attachments: false },
      estimatedInputTokens: expect.any(Number),
      payloadHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      expiresAt: new Date((t.clock.now() + 600) * 1000).toISOString().replace(".000Z", "Z"),
    });
    expect(res.body.estimatedInputTokens).toBeGreaterThan(0);
  });

  it("외부 호출이 한 번도 일어나지 않는다", async () => {
    const id = await register();
    expect((await preview(id)).status).toBe(200);
    expect(ai.analyze).toHaveBeenCalledTimes(0);
  });

  it("보관함의 이름·전화·이메일이 들어간 본문에서 모두 가려진다", async () => {
    await saveProfile([
      { key: "NAME", category: "BASIC", value: "김로비" },
      { key: "PHONE", category: "CONTACT", value: "010-1234-5678" },
      { key: "EMAIL", category: "CONTACT", value: "roby@example.com" },
    ]);
    const id = await register(
      "김로비 님 안녕하세요.\n\n연락처 010-1234-5678, 메일 roby@example.com로 확인했습니다.\n\n김로비 님 감사합니다.",
    );
    const res = await preview(id);
    const sent = JSON.stringify(res.body.payload);
    for (const secret of ["김로비", "010-1234-5678", "roby@example.com"]) expect(sent).not.toContain(secret);
    expect(res.body.payload.blocks[0].text).toBe("[이름] 님 안녕하세요.");
    expect(res.body.redactions).toEqual([
      { type: "NAME", count: 2 },
      { type: "PHONE", count: 1 },
      { type: "EMAIL", count: 1 },
    ]);
  });

  it("보관함에 없어도 전화·이메일·계좌번호·주민등록번호 형태는 가린다", async () => {
    const id = await register(
      "담당 02-123-4567 / help@example.org\n\n입금 110-123-456789, 번호 900101-1234567\n\n마감 2026-12-04 18:00",
    );
    const res = await preview(id);
    expect(res.body.payload.blocks.map((b: { text: string }) => b.text)).toEqual([
      "담당 [전화번호] / [이메일]",
      "입금 [계좌번호], 번호 [주민등록번호]",
      "마감 2026-12-04 18:00",
    ]);
    expect(res.body.redactions).toEqual([
      { type: "PHONE", count: 1 },
      { type: "EMAIL", count: 1 },
      { type: "ACCOUNT_NUMBER", count: 1 },
      { type: "ID_NUMBER", count: 1 },
    ]);
  });

  it("redact=false면 가리지 않는다", async () => {
    await saveProfile([{ key: "NAME", category: "BASIC", value: "김로비" }]);
    const id = await register();
    const res = await preview(id, { purposes: ["EVENTS"], redact: false });
    expect(res.body.payload.blocks[0].text).toContain("김로비");
    expect(res.body.redactions).toEqual([]);
  });

  it("블록 순서·내용이 같으면 payloadHash가 같고, 한 글자라도 다르면 다르다", async () => {
    const a = await register("첫째\n\n둘째\n\n셋째");
    const b = await register("첫째\n\n둘째\n\n셋째!");
    const first = await preview(a, { purposes: ["EVENTS"], selectedBlockIds: ["B02", "B01"] });
    const again = await preview(a, { purposes: ["EVENTS"], selectedBlockIds: ["B01", "B02"] });
    expect(first.body.payload.blocks.map((x: { blockId: string }) => x.blockId)).toEqual(["B01", "B02"]);
    expect(again.body.payloadHash).toBe(first.body.payloadHash);
    expect(again.body.previewId).not.toBe(first.body.previewId);
    const full = await preview(a, { purposes: ["EVENTS"] });
    const changed = await preview(b, { purposes: ["EVENTS"] });
    expect(changed.body.payloadHash).not.toBe(full.body.payloadHash);
    const otherPurpose = await preview(a, { purposes: ["REQUIREMENTS"] });
    expect(otherPurpose.body.payloadHash).not.toBe(full.body.payloadHash);
  });

  it("저장한 전송 본문은 암호화되어 있고 지문과 맞다", async () => {
    const id = await register();
    const res = await preview(id);
    const uuid = (res.body.previewId as string).slice(4);
    const row = t.db.conn
      .prepare(
        "SELECT payload_ciphertext, payload_hash, provider, model, purposes, expires_at FROM analysis_previews WHERE public_id = ?",
      )
      .get(uuid) as {
      payload_ciphertext: Buffer;
      payload_hash: string;
      provider: string;
      model: string;
      purposes: string;
      expires_at: number;
    };
    expect(row).toMatchObject({ provider: "fake-ai", model: "fake-model-1", expires_at: t.clock.now() + 600 });
    expect(JSON.parse(row.purposes)).toEqual(["REQUIREMENTS", "EVENTS"]);
    expect(row.payload_ciphertext.includes(Buffer.from("직무교육"))).toBe(false);
    const bytes = t.app.get(FieldCrypto).open(row.payload_ciphertext, `analysis_previews|${uuid}|1|payload`);
    expect(`sha256:${createHash("sha256").update(bytes).digest("hex")}`).toBe(res.body.payloadHash);
    expect(row.payload_hash).toBe(res.body.payloadHash);
    expect(JSON.parse(bytes.toString("utf8"))).toMatchObject({
      provider: "fake-ai",
      model: "fake-model-1",
      purposes: ["REQUIREMENTS", "EVENTS"],
      blocks: res.body.payload.blocks,
    });
  });

  it("직접 고른 서명 블록은 보내고 제외 표시를 끈다. 첨부는 항상 뺀다", async () => {
    const id = await register();
    const signed = await preview(id, { purposes: ["EVENTS"], selectedBlockIds: ["B04"] });
    expect(signed.body.excluded).toEqual({ signature: false, recipients: true, attachments: false });
    const mail = await http()
      .post("/api/sources")
      .set(AUTH)
      .field("sourceType", "MAIL_FILE")
      .field("title", "메일")
      .attach("file", eml({ text: "본문", attachment: { name: "form.docx", content: "x" } }), "mail.eml");
    const withAttachment = await preview(mail.body.sourceId as string);
    expect(withAttachment.body.excluded).toEqual({ signature: false, recipients: false, attachments: true });
  });

  it("다른 출처의 blockId나 없는 blockId는 400", async () => {
    const a = await register("가\n\n나");
    await register("다\n\n라\n\n마");
    const res = await preview(a, { purposes: ["EVENTS"], selectedBlockIds: ["B03"] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR", details: { fields: ["selectedBlockIds"] } });
  });

  it("값이 틀리거나 정의되지 않은 필드·쿼리는 400", async () => {
    const id = await register();
    for (const body of [
      {},
      { purposes: [] },
      { purposes: ["OTHER"] },
      { purposes: ["EVENTS", "EVENTS"] },
      { purposes: ["EVENTS"], selectedBlockIds: [] },
      { purposes: ["EVENTS"], selectedBlockIds: ["B01", "B01"] },
      { purposes: ["EVENTS"], redact: "yes" },
      { purposes: ["EVENTS"], timeZone: "Asia/Seoul" },
    ]) {
      const res = await preview(id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    const query = await http()
      .post(`/api/sources/${id}/analysis-preview?dryRun=1`)
      .set(AUTH)
      .send({ purposes: ["EVENTS"] });
    expect(query.status).toBe(400);
  });

  it("없는 출처는 404", async () => {
    expect((await preview(`SRC_${randomUUID()}`)).status).toBe(404);
    expect((await preview("DOC_1")).status).toBe(404);
  });

  it("잠금 중이면 423", async () => {
    const id = await register();
    t.keys.close();
    expect((await preview(id)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    const id = await register();
    expect(
      (
        await http()
          .post(`/api/sources/${id}/analysis-preview`)
          .send({ purposes: ["EVENTS"] })
      ).status,
    ).toBe(401);
  });
});

describe("C-03 AI 제공자가 없을 때", () => {
  it("409 AI_PROVIDER_NOT_CONFIGURED", async () => {
    const t = await createTestApp();
    try {
      t.unlock();
      const src = await request(t.app.getHttpServer())
        .post("/api/sources")
        .set(AUTH)
        .send({ sourceType: "MAIL_TEXT", title: "메일", text: "본문" });
      const res = await request(t.app.getHttpServer())
        .post(`/api/sources/${src.body.sourceId}/analysis-preview`)
        .set(AUTH)
        .send({ purposes: ["EVENTS"] });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: { code: "AI_PROVIDER_NOT_CONFIGURED", message: expect.any(String) } });
      expect(t.db.conn.prepare("SELECT count(*) AS n FROM analysis_previews").get()).toEqual({ n: 0 });
    } finally {
      await t.close();
    }
  });
});
