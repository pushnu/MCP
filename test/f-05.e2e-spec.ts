import request from "supertest";
import { tokenAad, type TokenEnvelope } from "../src/connector/envelopes.js";
import { GoogleHttpError, GoogleInvalidGrantError } from "../src/connector/google-auth.api.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { SourceService } from "../src/source/source.service.js";
import { seedGoogle } from "./support/connectors.js";
import {
  FakeGoogleApi,
  FakeGoogleAuthApi,
  googleOverrides,
  routeGmail,
  type FakeGmailMessage,
} from "./support/fake-google.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL_ = "/api/mail/messages";
const SCHEDULE = "(일정 OR 마감 OR 기한 OR 참가 OR 안내 OR 신청 OR 접수 OR filename:ics)";

const EXAMPLE: FakeGmailMessage = {
  id: "18c2f0a1b2c3d4e5",
  threadId: "18c2f0a1b2c3d4e5",
  subject: "[예시교육원] 12월 직무교육 참가 안내",
  from: '"예시교육원" <edu@example.org>',
  internalDate: Date.UTC(2026, 10, 28, 0, 0, 0),
  snippet: "12월 직무교육 참가를 안내드립니다. 첨부한 참가자 정보 확인서를...",
  parts: [
    { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain" }, { mimeType: "text/html" }] },
    { mimeType: "application/pdf", filename: "참가자_정보_확인서.pdf" },
  ],
};

describe("F-05 메일 검색", () => {
  let t: TestApp;
  let auth: FakeGoogleAuthApi;
  let google: FakeGoogleApi;

  beforeEach(async () => {
    auth = new FakeGoogleAuthApi();
    google = new FakeGoogleApi();
    t = await createTestApp({ overrides: googleOverrides(auth, google) });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const search = (query: Record<string, string> = {}) => http().get(URL_).query(query).set(AUTH);
  const listUrl = () =>
    new URL(google.get.mock.calls.find(([u]) => u.endsWith("/messages") || u.includes("/messages?"))![0]);
  const storedToken = () => {
    const row = t.db.conn.prepare("SELECT token_ciphertext FROM connectors").get() as { token_ciphertext: Buffer };
    return t.app.get(FieldCrypto).openJson<TokenEnvelope>(row.token_ciphertext, tokenAad("google"));
  };

  describe("공통", () => {
    beforeEach(() => {
      seedGoogle(t);
      routeGmail(google, []);
    });

    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(URL_)).status).toBe(401);
    });

    it("잠금 중이면 423이고 Google을 부르지 않는다", async () => {
      t.keys.close();
      expect((await search()).status).toBe(423);
      expect(google.get).not.toHaveBeenCalled();
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const res = await search({ label: "INBOX" });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it.each([
      ["limit", "51"],
      ["limit", "0"],
      ["after", "2026/11/01"],
      ["scheduleOnly", "yes"],
      ["keywords", ""],
    ])("%s=%s는 400", async (key, value) => {
      expect((await search({ [key]: value })).status).toBe(400);
    });
  });

  it("명세 예시와 같은 구조로 답한다", async () => {
    seedGoogle(t);
    routeGmail(google, [EXAMPLE]);
    const res = await search({ keywords: "직무교육", after: "2026-11-01", scheduleOnly: "true", limit: "20" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          messageId: "18c2f0a1b2c3d4e5",
          threadId: "18c2f0a1b2c3d4e5",
          subject: "[예시교육원] 12월 직무교육 참가 안내",
          from: { name: "예시교육원", email: "edu@example.org" },
          receivedAt: "2026-11-28T00:00:00Z",
          snippet: "12월 직무교육 참가를 안내드립니다. 첨부한 참가자 정보 확인서를...",
          hasAttachments: true,
          hasIcs: false,
          importedSourceId: null,
        },
      ],
      nextCursor: null,
      appliedQuery: `"직무교육" after:2026/11/01 ${SCHEDULE}`,
    });
    const list = listUrl();
    expect(list.searchParams.get("q")).toBe(res.body.appliedQuery);
    expect(list.searchParams.get("maxResults")).toBe("20");
    expect(google.get.mock.calls.every(([, token]) => token === "fake-access-roby")).toBe(true);
  });

  it("검색어에 따옴표·괄호·OR·-가 있어도 다른 조건을 바꾸지 못한다", async () => {
    seedGoogle(t);
    routeGmail(google, []);
    const res = await search({
      keywords: 'a" OR from:x (b) -c',
      from: 'edu@example.org" OR "x',
      before: "2026-12-31",
      hasAttachment: "true",
      scheduleOnly: "false",
    });
    expect(res.status).toBe(200);
    expect(res.body.appliedQuery).toBe(
      '"a" "OR" "from:x" "(b)" "-c" from:"edu@example.org OR x" before:2026/12/31 has:attachment',
    );
    expect(listUrl().searchParams.get("q")).toBe(res.body.appliedQuery);
  });

  it("q가 있으면 다른 조건을 무시하고 그대로 쓴다", async () => {
    seedGoogle(t);
    routeGmail(google, []);
    const res = await search({ q: "label:inbox newer_than:7d", keywords: "무시", scheduleOnly: "true" });
    expect(res.body.appliedQuery).toBe("label:inbox newer_than:7d");
  });

  it("조건이 없으면 일정 키워드 묶음만 쓴다", async () => {
    seedGoogle(t);
    routeGmail(google, []);
    const res = await search();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], nextCursor: null, appliedQuery: SCHEDULE });
  });

  it("cursor는 pageToken으로, nextPageToken은 nextCursor로", async () => {
    seedGoogle(t);
    routeGmail(google, [EXAMPLE], { nextPageToken: "page-2-token" });
    const res = await search({ cursor: "page-1-token", limit: "5" });
    expect(res.body.nextCursor).toBe("page-2-token");
    expect(listUrl().searchParams.get("pageToken")).toBe("page-1-token");
    expect(listUrl().searchParams.get("maxResults")).toBe("5");
  });

  it("메일 머리글만 받고 본문 데이터는 요청하지 않는다", async () => {
    seedGoogle(t);
    routeGmail(google, [EXAMPLE]);
    await search();
    const detail = new URL(google.get.mock.calls.find(([u]) => u.includes(`/messages/${EXAMPLE.id}`))![0]);
    expect(detail.searchParams.get("fields")).toBeTruthy();
    expect(detail.searchParams.get("fields")).not.toContain("data");
    expect(detail.searchParams.get("fields")).not.toContain("body");
  });

  it("첨부·ICS 여부를 구조에서 알아낸다", async () => {
    seedGoogle(t);
    routeGmail(google, [
      {
        id: "m1",
        subject: "초대",
        parts: [{ mimeType: "text/plain" }, { mimeType: "text/calendar", filename: "invite.ics" }],
      },
      { id: "m2", subject: "본문만", from: "edu@example.org" },
    ]);
    const res = await search();
    expect(
      res.body.items.map((i: { hasAttachments: boolean; hasIcs: boolean }) => [i.hasAttachments, i.hasIcs]),
    ).toEqual([
      [true, true],
      [false, false],
    ]);
    expect(res.body.items[1].from).toEqual({ name: null, email: "edu@example.org" });
  });

  it("머리글 요청은 동시에 5개까지", async () => {
    seedGoogle(t);
    const messages = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, subject: `메일 ${i}` }));
    routeGmail(google, messages);
    const route = google.get.getMockImplementation()!;
    let active = 0;
    let max = 0;
    google.get.mockImplementation(async (url, token, signal) => {
      active += 1;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return route(url, token, signal);
    });
    const res = await search();
    expect(res.body.items).toHaveLength(12);
    expect(res.body.items.map((i: { messageId: string }) => i.messageId)).toEqual(messages.map((m) => m.id));
    expect(max).toBeLessThanOrEqual(5);
  });

  it("이미 가져온 메일은 importedSourceId가 있다", async () => {
    seedGoogle(t);
    routeGmail(google, [EXAMPLE]);
    const { source } = t.app.get(SourceService).register({
      sourceType: "MAIL_GMAIL",
      title: "가져온 메일",
      text: "김로비 님, 직무교육 안내입니다.",
      sender: null,
      receivedAt: null,
      fileName: null,
      mimeType: null,
      attachments: [],
    });
    t.db.conn
      .prepare("UPDATE sources SET external_id_hmac = ? WHERE id = ?")
      .run(t.app.get(FieldCrypto).hmac(EXAMPLE.id, "gmail-message"), source.id);
    const res = await search();
    expect(res.body.items[0].importedSourceId).toBe(`SRC_${source.publicId}`);
  });

  it("검색 전후 DB 내용이 같다(토큰 갱신·last_used_at 제외)", async () => {
    seedGoogle(t);
    routeGmail(google, [EXAMPLE]);
    const dump = () => {
      const tables = (
        t.db.conn.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name <> 'connectors'").all() as {
          name: string;
        }[]
      ).map((r) => r.name);
      return Object.fromEntries(tables.map((n) => [n, t.db.conn.prepare(`SELECT * FROM "${n}"`).all()]));
    };
    const connector = () =>
      t.db.conn.prepare("SELECT status, granted_scopes, account_ciphertext, connected_at FROM connectors").get();
    const before = { tables: dump(), connector: connector() };
    t.clock.value += 60;
    expect((await search({ keywords: "직무교육" })).status).toBe(200);
    expect({ tables: dump(), connector: connector() }).toEqual(before);
    expect(
      (t.db.conn.prepare("SELECT last_used_at FROM connectors").get() as { last_used_at: number }).last_used_at,
    ).toBe(t.clock.now());
  });

  describe("연결·권한", () => {
    it("연결되어 있지 않으면 409 GOOGLE_NOT_CONNECTED", async () => {
      const res = await search();
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("GOOGLE_NOT_CONNECTED");
      expect(google.get).not.toHaveBeenCalled();
    });

    it("Gmail 권한이 없으면 409", async () => {
      seedGoogle(t, { features: ["CALENDAR_READ"] });
      const res = await search();
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("GOOGLE_SCOPE_NOT_GRANTED");
      expect(google.get).not.toHaveBeenCalled();
    });

    it("EXPIRED면 409 GOOGLE_AUTH_EXPIRED", async () => {
      seedGoogle(t, { status: "EXPIRED" });
      const res = await search();
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("GOOGLE_AUTH_EXPIRED");
    });
  });

  describe("Google 오류", () => {
    beforeEach(() => seedGoogle(t));

    it("429는 429 RATE_LIMITED", async () => {
      google.get.mockRejectedValue(new GoogleHttpError(429));
      const res = await search();
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("RATE_LIMITED");
    });

    it.each([500, 503, 403, 404])("%s는 502 GMAIL_API_ERROR이고 원문을 넣지 않는다", async (status) => {
      google.get.mockRejectedValue(new GoogleHttpError(status));
      const res = await search();
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("GMAIL_API_ERROR");
      expect(JSON.stringify(res.body)).not.toContain("google api");
    });

    it("Gmail API가 꺼져 있으면 502 GMAIL_API_ERROR와 켜는 곳을 알린다", async () => {
      google.get.mockRejectedValue(new GoogleHttpError(403, true));
      const res = await search();
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("GMAIL_API_ERROR");
      expect(res.body.error.message).toContain("Gmail API");
      expect(res.body.error.message).toContain("라이브러리");
    });

    it("네트워크 오류도 502", async () => {
      google.get.mockRejectedValue(new TypeError("fetch failed"));
      const res = await search();
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("GMAIL_API_ERROR");
    });

    it("머리글 요청 하나가 실패하면 502", async () => {
      routeGmail(google, [EXAMPLE, { id: "gone" }]);
      const route = google.get.getMockImplementation()!;
      google.get.mockImplementation(async (url, token, signal) => {
        if (url.includes("/messages/gone")) throw new GoogleHttpError(500);
        return route(url, token, signal);
      });
      expect((await search()).status).toBe(502);
    });
  });

  describe("토큰 갱신", () => {
    it("토큰 만료 때 동시에 세 요청이 와도 갱신은 한 번", async () => {
      seedGoogle(t);
      routeGmail(google, [EXAMPLE]);
      t.clock.value += 7200;
      auth.refresh.mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 20));
        return auth.tokens({ accessToken: "fake-access-renewed", refreshToken: null });
      });
      const results = await Promise.all([search(), search(), search()]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(auth.refresh).toHaveBeenCalledTimes(1);
      expect(auth.refresh.mock.calls[0]![0].refreshToken).toBe("fake-refresh-roby");
      expect(google.get.mock.calls.every(([, token]) => token === "fake-access-renewed")).toBe(true);
      expect(storedToken()).toEqual({
        accessToken: "fake-access-renewed",
        refreshToken: "fake-refresh-roby",
        expiresAt: t.clock.now() + 3600,
      });
    });

    it("Gmail이 401이면 한 번만 갱신하고 다시 시도한다", async () => {
      seedGoogle(t);
      routeGmail(google, []);
      const route = google.get.getMockImplementation()!;
      google.get.mockImplementation(async (url, token, signal) => {
        if (token === "fake-access-roby") throw new GoogleHttpError(401);
        return route(url, token, signal);
      });
      auth.refresh.mockResolvedValue(auth.tokens({ accessToken: "fake-access-renewed", refreshToken: null }));
      const res = await search();
      expect(res.status).toBe(200);
      expect(auth.refresh).toHaveBeenCalledTimes(1);
    });

    it("다시 시도해도 401이면 갱신을 반복하지 않고 502", async () => {
      seedGoogle(t);
      google.get.mockRejectedValue(new GoogleHttpError(401));
      auth.refresh.mockResolvedValue(auth.tokens({ accessToken: "fake-access-renewed", refreshToken: null }));
      const res = await search();
      expect(res.status).toBe(502);
      expect(auth.refresh).toHaveBeenCalledTimes(1);
    });

    it("갱신이 invalid_grant면 EXPIRED, 409 GOOGLE_AUTH_EXPIRED, CONNECTOR_EXPIRED 알림", async () => {
      seedGoogle(t);
      t.clock.value += 7200;
      auth.refresh.mockRejectedValue(new GoogleInvalidGrantError());
      const res = await search();
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("GOOGLE_AUTH_EXPIRED");
      expect((t.db.conn.prepare("SELECT status FROM connectors").get() as { status: string }).status).toBe("EXPIRED");
      const notes = await http().get("/api/notifications").set(AUTH);
      expect(notes.body.items.map((n: { type: string }) => n.type)).toEqual(["CONNECTOR_EXPIRED"]);
      // 다시 검색해도 갱신을 또 시도하지 않는다.
      expect((await search()).status).toBe(409);
      expect(auth.refresh).toHaveBeenCalledTimes(1);
    });
  });
});
