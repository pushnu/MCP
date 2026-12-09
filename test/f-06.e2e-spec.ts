import request from "supertest";
import { GoogleHttpError } from "../src/connector/google-auth.api.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { seedGoogle } from "./support/connectors.js";
import { FakeGoogleApi, FakeGoogleAuthApi, googleOverrides } from "./support/fake-google.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const MSG = "18c2f0a1b2c3d4e5";
const THREAD = "18c2f0a1b2c3d4e0";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const b64 = (data: Buffer | string): string => Buffer.from(data).toString("base64url");

const BODY = [
  "김로비 님, 안녕하세요.",
  "",
  "12월 직무교육 참가를 안내드립니다. 12월 10일까지 첨부한 참가자 정보 확인서를 보내 주세요.",
  "",
  "예시교육원 드림",
].join("\n");

interface Part {
  partId: string;
  mimeType: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body: { size: number; data?: string; attachmentId?: string };
  parts?: Part[];
}

/** format=full 모양의 Gmail 메일 */
function fullMessage(o: { id?: string; parts: Part[]; subject?: string }): Record<string, unknown> {
  return {
    id: o.id ?? MSG,
    threadId: THREAD,
    snippet: "12월 직무교육 참가를 안내드립니다.",
    internalDate: String(Date.UTC(2026, 10, 28, 0, 0, 0)),
    payload: {
      partId: "",
      mimeType: "multipart/mixed",
      filename: "",
      headers: [
        { name: "Subject", value: o.subject ?? "[예시교육원] 12월 직무교육 참가 안내" },
        { name: "From", value: "예시교육원 <edu@example.org>" },
        { name: "To", value: "roby@example.test" },
      ],
      body: { size: 0 },
      parts: o.parts,
    },
  };
}

const plain = (partId: string, text: string, charset = "UTF-8"): Part => ({
  partId,
  mimeType: "text/plain",
  filename: "",
  headers: [{ name: "Content-Type", value: `text/plain; charset=${charset}` }],
  body: { size: Buffer.byteLength(text), data: b64(text) },
});

const attachment = (partId: string, filename: string, mimeType: string, size: number, attachmentId: string): Part => ({
  partId,
  mimeType,
  filename,
  headers: [{ name: "Content-Disposition", value: `attachment; filename="${filename}"` }],
  body: { size, attachmentId },
});

const DOCX_BYTES = Buffer.from("PK\u0003\u0004 가상 참가자 정보 확인서 김로비");
const ICS_BYTES = Buffer.from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n");

describe("F-06 메일 가져오기", () => {
  let t: TestApp;
  let auth: FakeGoogleAuthApi;
  let google: FakeGoogleApi;
  /** 첨부 토큰은 요청마다 바뀐다(Gmail 동작 흉내). */
  let fetches = 0;
  let message: () => Record<string, unknown>;
  let attachmentData: Record<string, Buffer>;

  const standard = (): Record<string, unknown> =>
    fullMessage({
      parts: [
        plain("0", BODY),
        attachment("1", "참가자_정보_확인서.docx", DOCX, DOCX_BYTES.length, `att-docx-${fetches}`),
        attachment("2", "invite.ics", "text/calendar", ICS_BYTES.length, `att-ics-${fetches}`),
      ],
    });

  beforeEach(async () => {
    auth = new FakeGoogleAuthApi();
    google = new FakeGoogleApi();
    fetches = 0;
    message = standard;
    attachmentData = {};
    google.get.mockImplementation(async (url) => {
      const u = new URL(url);
      const m = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)(?:\/attachments\/([^/]+))?$/.exec(u.pathname);
      if (!m) throw new GoogleHttpError(404);
      const [, id, attId] = m;
      if (attId !== undefined) {
        const current = fetches - 1;
        if (attId === `att-docx-${current}`)
          return { size: DOCX_BYTES.length, data: b64(attachmentData.docx ?? DOCX_BYTES) };
        if (attId === `att-ics-${current}`) return { size: ICS_BYTES.length, data: b64(ICS_BYTES) };
        throw new GoogleHttpError(400);
      }
      const msg = message();
      if (id !== msg.id) throw new GoogleHttpError(404);
      fetches += 1;
      return msg;
    });
    t = await createTestApp({ overrides: googleOverrides(auth, google) });
    t.unlock();
    seedGoogle(t);
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const importMail = (id = MSG, body: Record<string, unknown> = {}) =>
    http().post(`/api/mail/messages/${id}/import`).set(AUTH).send(body);
  const source = async (sourceId: string) => (await http().get(`/api/sources/${sourceId}`).set(AUTH)).body;
  const sourceCount = () => (t.db.conn.prepare("SELECT count(*) AS n FROM sources").get() as { n: number }).n;
  const crypto = () => t.app.get(FieldCrypto);

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().post(`/api/mail/messages/${MSG}/import`).send({})).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await importMail()).status).toBe(423);
      expect(google.get).not.toHaveBeenCalled();
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      expect((await importMail(MSG, { attachmentIds: [], force: true })).status).toBe(400);
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const res = await http().post(`/api/mail/messages/${MSG}/import`).query({ x: "1" }).set(AUTH).send({});
      expect(res.status).toBe(400);
    });

    it.each(["abc-def", "a".repeat(65), "..%2F..%2Fx"])("messageId %s는 400", async (id) => {
      const res = await importMail(id);
      expect(res.status).toBe(400);
      expect(google.get).not.toHaveBeenCalled();
    });

    it.each([
      { attachmentIds: "ATT_x" },
      { attachmentIds: ["a", "a"] },
      {
        attachmentIds: Array(11)
          .fill("x")
          .map((x, i) => `${x}${i}`),
      },
    ])("attachmentIds %j는 400", async (body) => {
      expect((await importMail(MSG, body)).status).toBe(400);
    });
  });

  it("처음 가져오면 201, 명세 예시와 같은 구조", async () => {
    const res = await importMail(MSG, { attachmentIds: [] });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      sourceId: expect.stringMatching(/^SRC_/),
      sourceType: "MAIL_GMAIL",
      title: "[예시교육원] 12월 직무교육 참가 안내",
      blockCount: expect.any(Number),
      attachments: [
        {
          attachmentId: expect.stringMatching(/^ATT_/),
          fileName: "참가자_정보_확인서.docx",
          mimeType: DOCX,
          imported: false,
        },
        {
          attachmentId: expect.stringMatching(/^ATT_/),
          fileName: "invite.ics",
          mimeType: "text/calendar",
          imported: false,
        },
      ],
      icsAttachmentIds: [res.body.attachments[1].attachmentId],
      alreadyExists: false,
      createdAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
    expect(res.body.blockCount).toBeGreaterThan(0);

    const detail = await source(res.body.sourceId);
    expect(detail.gmail).toEqual({ messageId: MSG, threadId: THREAD });
    expect(detail.sender).toEqual({ name: "예시교육원", email: "edu@example.org" });
    expect(detail.receivedAt).toBe("2026-11-28T00:00:00Z");
    expect(detail.blocks.map((b: { text: string }) => b.text).join("\n")).toContain("12월 10일까지");

    const row = t.db.conn
      .prepare(
        `SELECT s.external_id_hmac, s.thread_hmac, c.kind, c.source_key FROM sources s
           JOIN calendar_sources c ON c.id = s.calendar_source_id`,
      )
      .get() as { external_id_hmac: Buffer; thread_hmac: Buffer; kind: string; source_key: string };
    expect(row.external_id_hmac.equals(crypto().hmac(MSG, "gmail-message"))).toBe(true);
    expect(row.thread_hmac.equals(crypto().hmac(THREAD, "gmail-thread"))).toBe(true);
    expect(row.kind).toBe("mail");
    expect(row.source_key).toBe(crypto().hmac(MSG, "gmail-message").toString("hex"));
  });

  it("메일 검색(F-05)에 importedSourceId가 나타난다", async () => {
    const res = await importMail();
    google.get.mockImplementation(async (url) =>
      new URL(url).pathname.endsWith("/messages")
        ? { messages: [{ id: MSG, threadId: THREAD }] }
        : fullMessage({ parts: [] }),
    );
    const found = await http().get("/api/mail/messages").set(AUTH);
    expect(found.body.items[0].importedSourceId).toBe(res.body.sourceId);
  });

  it("이미 가져온 메일이고 새 첨부가 없으면 Google을 부르지 않고 200", async () => {
    const first = await importMail();
    google.get.mockClear();
    const again = await importMail(MSG, {});
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ ...first.body, alreadyExists: true });
    expect(google.get).not.toHaveBeenCalled();
  });

  it("같은 메일을 동시에 두 번 가져와도 출처는 1개", async () => {
    const [a, b] = await Promise.all([importMail(), importMail()]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 201]);
    expect(a.body.sourceId).toBe(b.body.sourceId);
    expect(sourceCount()).toBe(1);
  });

  it("첨부를 나중에 추가로 가져와도 본문 블록은 그대로다", async () => {
    const first = await importMail();
    const before = await source(first.body.sourceId);
    const docxId = first.body.attachments[0].attachmentId as string;

    const res = await importMail(MSG, { attachmentIds: [docxId] });
    expect(res.status).toBe(200);
    expect(res.body.alreadyExists).toBe(true);
    expect(res.body.attachments.map((a: { imported: boolean }) => a.imported)).toEqual([true, false]);

    const after = await source(first.body.sourceId);
    expect(after.blocks).toEqual(before.blocks);
    expect(after.attachments[0]).toMatchObject({ attachmentId: docxId, imported: true, sizeBytes: DOCX_BYTES.length });

    // 첨부 토큰은 저장해서 쓰지 않고, 다시 받은 메일의 파트 번호로 찾는다.
    const urls = google.get.mock.calls.map(([u]) => new URL(u).pathname);
    expect(urls.filter((u) => u.includes("/attachments/"))).toEqual([
      `/gmail/v1/users/me/messages/${MSG}/attachments/att-docx-1`,
    ]);
    const stored = t.db.conn.prepare("SELECT content_ciphertext FROM source_attachments ORDER BY id LIMIT 1").get() as {
      content_ciphertext: Buffer;
    };
    expect(stored.content_ciphertext.includes(DOCX_BYTES)).toBe(false);
    expect(sourceCount()).toBe(1);
  });

  it("이미 가져온 첨부만 다시 요청하면 Google을 부르지 않는다", async () => {
    const first = await importMail();
    const docxId = first.body.attachments[0].attachmentId as string;
    await importMail(MSG, { attachmentIds: [docxId] });
    google.get.mockClear();
    const res = await importMail(MSG, { attachmentIds: [docxId] });
    expect(res.status).toBe(200);
    expect(google.get).not.toHaveBeenCalled();
  });

  it("처음 가져오기에 첨부 ID를 보내면 404", async () => {
    const res = await importMail(MSG, { attachmentIds: ["ATT_00000000-0000-4000-8000-000000000000"] });
    expect(res.status).toBe(404);
    expect(sourceCount()).toBe(0);
  });

  it("이 메일의 첨부가 아닌 ID는 404", async () => {
    await importMail();
    const res = await importMail(MSG, { attachmentIds: ["ATT_00000000-0000-4000-8000-000000000000"] });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("없는 메일은 404 NOT_FOUND", async () => {
    const res = await importMail("ffffffffffffffff");
    expect(res.status).toBe(404);
    expect(res.body.error).toEqual({ code: "NOT_FOUND", message: "메일을 찾을 수 없습니다." });
  });

  it("HTML만 있는 메일은 글만 뽑는다", async () => {
    const html =
      "<html><head><style>p{}</style></head><body><p>김로비 님,</p><p>12월 10일 <b>마감</b>입니다.</p><script>x()</script></body></html>";
    message = () =>
      fullMessage({
        parts: [{ partId: "0", mimeType: "text/html", filename: "", body: { size: html.length, data: b64(html) } }],
      });
    const res = await importMail();
    expect(res.status).toBe(201);
    const text = (await source(res.body.sourceId)).blocks.map((b: { text: string }) => b.text).join("\n");
    expect(text).toContain("12월 10일 마감입니다.");
    expect(text).not.toMatch(/<|script|x\(\)/);
  });

  it("여러 부분으로 된 메일은 text/plain을 우선한다", async () => {
    const html = "<p>HTML 본문</p>";
    message = () =>
      fullMessage({
        parts: [
          {
            partId: "0",
            mimeType: "multipart/alternative",
            filename: "",
            body: { size: 0 },
            parts: [
              plain("0.0", "평문 본문입니다. 김로비"),
              { partId: "0.1", mimeType: "text/html", filename: "", body: { size: html.length, data: b64(html) } },
            ],
          },
        ],
      });
    const res = await importMail();
    const text = (await source(res.body.sourceId)).blocks.map((b: { text: string }) => b.text).join("\n");
    expect(text).toBe("평문 본문입니다. 김로비");
  });

  it("EUC-KR 본문이 깨지지 않는다", async () => {
    // "김로비 직무교육" (EUC-KR)
    const euckr = Buffer.from([
      0xb1, 0xe8, 0xb7, 0xce, 0xba, 0xf1, 0x20, 0xc1, 0xf7, 0xb9, 0xab, 0xb1, 0xb3, 0xc0, 0xb0,
    ]);
    message = () =>
      fullMessage({
        parts: [
          {
            partId: "0",
            mimeType: "text/plain",
            filename: "",
            headers: [{ name: "Content-Type", value: 'text/plain; charset="EUC-KR"' }],
            body: { size: euckr.length, data: b64(euckr) },
          },
        ],
      });
    const res = await importMail();
    const text = (await source(res.body.sourceId)).blocks.map((b: { text: string }) => b.text).join("\n");
    expect(text).toBe("김로비 직무교육");
  });

  it("첨부 파일 이름의 경로 문자가 저장 위치에 영향을 주지 않는다", async () => {
    message = () =>
      fullMessage({ parts: [plain("0", BODY), attachment("1", "..\\..\\..\\Windows/참가.docx", DOCX, 10, "att-x")] });
    const res = await importMail();
    expect(res.body.attachments[0].fileName).toBe("참가.docx");
  });

  it("본문이 같은 다른 출처(붙여넣기)가 있으면 그 출처를 돌려준다", async () => {
    const pasted = await http()
      .post("/api/sources")
      .set(AUTH)
      .send({ sourceType: "MAIL_TEXT", title: "붙여넣은 메일", text: BODY });
    expect(pasted.status).toBe(201);
    const res = await importMail();
    expect(res.status).toBe(200);
    expect(res.body.sourceId).toBe(pasted.body.sourceId);
    expect(res.body.alreadyExists).toBe(true);
    expect(sourceCount()).toBe(1);
  });

  describe("첨부 크기", () => {
    it("파일당 10MB를 넘는 첨부는 내려받지 않고 413", async () => {
      message = () =>
        fullMessage({
          parts: [plain("0", BODY), attachment("1", "큰파일.pdf", "application/pdf", 10 * 1024 * 1024 + 1, "att-big")],
        });
      const first = await importMail();
      const res = await importMail(MSG, { attachmentIds: [first.body.attachments[0].attachmentId] });
      expect(res.status).toBe(413);
      expect(google.get.mock.calls.some(([u]) => u.includes("/attachments/"))).toBe(false);
    });

    it("받은 크기가 알려준 크기보다 커서 10MB를 넘으면 중단하고 저장하지 않는다", async () => {
      const first = await importMail();
      attachmentData.docx = Buffer.alloc(10 * 1024 * 1024 + 1, 1);
      const res = await importMail(MSG, { attachmentIds: [first.body.attachments[0].attachmentId] });
      expect(res.status).toBe(413);
      const row = t.db.conn
        .prepare("SELECT count(*) AS n FROM source_attachments WHERE imported_at IS NOT NULL")
        .get() as {
        n: number;
      };
      expect(row.n).toBe(0);
    });

    it("합계 25MB를 넘으면 413이고 아무것도 저장하지 않는다", async () => {
      const nine = 9 * 1024 * 1024;
      message = () =>
        fullMessage({
          parts: [
            plain("0", BODY),
            attachment("1", "a.pdf", "application/pdf", nine, "att-a"),
            attachment("2", "b.pdf", "application/pdf", nine, "att-b"),
            attachment("3", "c.pdf", "application/pdf", nine, "att-c"),
          ],
        });
      const first = await importMail();
      const ids = first.body.attachments.map((a: { attachmentId: string }) => a.attachmentId);
      const res = await importMail(MSG, { attachmentIds: ids });
      expect(res.status).toBe(413);
      const row = t.db.conn
        .prepare("SELECT count(*) AS n FROM source_attachments WHERE imported_at IS NOT NULL")
        .get() as {
        n: number;
      };
      expect(row.n).toBe(0);
    });
  });

  describe("연결·오류", () => {
    it("연결되어 있지 않으면 409", async () => {
      t.db.conn.prepare("UPDATE connectors SET status = 'NOT_CONNECTED', token_ciphertext = NULL").run();
      const res = await importMail();
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("GOOGLE_NOT_CONNECTED");
    });

    it("Gmail 5xx는 502이고 저장하지 않는다", async () => {
      google.get.mockRejectedValue(new GoogleHttpError(503));
      const res = await importMail();
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("GMAIL_API_ERROR");
      expect(sourceCount()).toBe(0);
    });
  });
});
