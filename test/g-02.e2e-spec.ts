import request from "supertest";
import { GoogleHttpError } from "../src/connector/google-auth.api.js";
import { insertEvent } from "./support/calendar.js";
import { seedGoogle } from "./support/connectors.js";
import { FakeGoogleApi, FakeGoogleAuthApi, googleOverrides } from "./support/fake-google.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL_ = "/api/calendar/imports/google";
const BODY = { timeMin: "2027-01-01T00:00:00+09:00", timeMax: "2027-02-28T23:59:59+09:00" };
const EVENTS_PATH = "/calendar/v3/calendars/primary/events";

interface GEvent {
  id: string;
  iCalUID?: string;
  status?: string;
  summary?: string;
  location?: string;
  start?: Record<string, string>;
  end?: Record<string, string>;
  updated?: string;
  recurringEventId?: string;
  originalStartTime?: Record<string, string>;
}

const gEvent = (o: Partial<GEvent> & { id: string }): GEvent => ({
  iCalUID: `${o.id}@google.com`,
  status: "confirmed",
  summary: "직무교육",
  start: { dateTime: "2027-01-10T14:00:00+09:00", timeZone: "Asia/Seoul" },
  end: { dateTime: "2027-01-10T16:00:00+09:00", timeZone: "Asia/Seoul" },
  updated: "2026-12-01T00:00:00.000Z",
  ...o,
});

describe("G-02 Google 일정 수집", () => {
  let t: TestApp;
  let auth: FakeGoogleAuthApi;
  let google: FakeGoogleApi;
  let pages: GEvent[][];

  beforeEach(async () => {
    auth = new FakeGoogleAuthApi();
    google = new FakeGoogleApi();
    pages = [[gEvent({ id: "a" })]];
    google.get.mockImplementation(async (url) => {
      const u = new URL(url);
      const token = u.searchParams.get("pageToken");
      const index = token === null ? 0 : Number(token.replace("page-", ""));
      const items = pages[index];
      if (!items) throw new GoogleHttpError(400);
      return {
        kind: "calendar#events",
        timeZone: "Asia/Seoul",
        items,
        ...(index + 1 < pages.length ? { nextPageToken: `page-${index + 1}` } : {}),
      };
    });
    t = await createTestApp({ overrides: googleOverrides(auth, google) });
    t.unlock();
    seedGoogle(t);
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const run = (body: Record<string, unknown> = {}) =>
    http()
      .post(URL_)
      .set(AUTH)
      .send({ ...BODY, ...body });
  const candidates = () =>
    t.db.conn
      .prepare(
        "SELECT public_id, status, change_type, start_utc, end_utc, target_event_id FROM event_candidates ORDER BY id",
      )
      .all() as {
      public_id: string;
      status: string;
      change_type: string;
      start_utc: number | null;
      end_utc: number | null;
      target_event_id: number | null;
    }[];
  const markRegistered = (candidateId: string): number => {
    const c = t.db.conn
      .prepare("SELECT id, source_item_id, start_utc, end_utc FROM event_candidates WHERE public_id = ?")
      .get(candidateId.slice(4)) as { id: number; source_item_id: number; start_utc: number; end_utc: number };
    const eventId = insertEvent(t, { title: "직무교육", start: c.start_utc, end: c.end_utc });
    const row = (
      t.db.conn.prepare("SELECT id FROM calendar_events WHERE public_id = ?").get(eventId.slice(4)) as { id: number }
    ).id;
    t.db.conn
      .prepare("UPDATE event_candidates SET status = 'applied', result_event_id = ?, reviewed_at = ? WHERE id = ?")
      .run(row, t.clock.now(), c.id);
    t.db.conn.prepare("UPDATE calendar_source_items SET linked_event_id = ? WHERE id = ?").run(row, c.source_item_id);
    return row;
  };

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().post(URL_).send(BODY)).status).toBe(401);
    });

    it("잠금 중이면 423이고 Google을 부르지 않는다", async () => {
      t.keys.close();
      expect((await run()).status).toBe(423);
      expect(google.get).not.toHaveBeenCalled();
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      expect((await run({ maxResults: 10 })).status).toBe(400);
    });

    it("정의되지 않은 쿼리는 400", async () => {
      expect((await http().post(URL_).query({ x: "1" }).set(AUTH).send(BODY)).status).toBe(400);
    });

    it.each([
      [{ timeMin: undefined }],
      [{ timeMin: "2027-01-01T00:00:00" }],
      [{ timeMax: "2027-01-01" }],
      [{ timeMax: "2027-07-01T00:00:01+09:00" }],
      [{ timeMax: "2027-01-01T00:00:00+09:00" }],
      [{ timeMax: "2026-12-31T00:00:00+09:00" }],
    ])("%j는 400", async (patch) => {
      const res = await run(patch);
      expect(res.status).toBe(400);
      expect(google.get).not.toHaveBeenCalled();
    });
  });

  it("명세 예시와 같은 구조로 답하고, 보내는 요청은 모두 GET이다", async () => {
    const res = await run();
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      importId: expect.stringMatching(/^IMP_/),
      calendarId: "primary",
      origin: "GOOGLE_CALENDAR",
      sourceId: expect.stringMatching(/^SRC_/),
      totalEvents: 1,
      createdCandidates: 1,
      updatedCandidates: 0,
      skippedDuplicates: 0,
      cancelledEvents: 0,
      candidateIds: [expect.stringMatching(/^CND_/)],
      errors: [],
      createdAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
    const u = new URL(google.get.mock.calls[0]![0]);
    expect(u.origin).toBe("https://www.googleapis.com");
    expect(u.pathname).toBe(EVENTS_PATH);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      singleEvents: "true",
      showDeleted: "true",
      maxResults: "250",
      timeMin: "2027-01-01T00:00:00+09:00",
      timeMax: "2027-02-28T23:59:59+09:00",
    });
    // GoogleApi는 GET만 한다. 토큰 주소(POST)는 부르지 않았다.
    expect(auth.exchangeCode).not.toHaveBeenCalled();
    expect(auth.refresh).not.toHaveBeenCalled();
    const c = await http().get(`/api/event-candidates/${res.body.candidateIds[0]}`).set(AUTH);
    expect(c.body).toMatchObject({ title: "직무교육", start: "2027-01-10T14:00:00+09:00", timeZone: "Asia/Seoul" });
  });

  it("calendarId는 인코딩해 경로에 넣고 keyword는 q로 보낸다", async () => {
    await run({ calendarId: "team/../x@group.calendar.google.com", keyword: "교육" });
    const u = new URL(google.get.mock.calls[0]![0]);
    expect(u.pathname).toBe("/calendar/v3/calendars/team%2F..%2Fx%40group.calendar.google.com/events");
    expect(u.searchParams.get("q")).toBe("교육");
  });

  it("두 페이지 응답을 모두 읽는다", async () => {
    pages = [[gEvent({ id: "a" })], [gEvent({ id: "b", start: { date: "2027-01-20" }, end: { date: "2027-01-22" } })]];
    const res = await run();
    expect(res.body).toMatchObject({ totalEvents: 2, createdCandidates: 2 });
    expect(google.get).toHaveBeenCalledTimes(2);
    expect(new URL(google.get.mock.calls[1]![0]).searchParams.get("pageToken")).toBe("page-1");
  });

  it("두 번째 페이지에서 실패하면 후보가 0개이고 502", async () => {
    pages = [[gEvent({ id: "a" })], [gEvent({ id: "b" })]];
    const route = google.get.getMockImplementation()!;
    google.get.mockImplementation(async (url, token, signal) => {
      if (new URL(url).searchParams.get("pageToken") === "page-1") throw new GoogleHttpError(503);
      return route(url, token, signal);
    });
    const res = await run();
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("GOOGLE_CALENDAR_API_ERROR");
    expect(candidates()).toHaveLength(0);
    expect((t.db.conn.prepare("SELECT count(*) AS n FROM calendar_imports").get() as { n: number }).n).toBe(0);
  });

  it("2,500개를 넘으면 400으로 기간을 줄이도록 안내한다", async () => {
    pages = Array.from({ length: 11 }, (_, p) => Array.from({ length: 250 }, (_, i) => gEvent({ id: `e${p}x${i}` })));
    const res = await run();
    expect(res.status).toBe(400);
    expect(candidates()).toHaveLength(0);
  });

  it("같은 일정 재수집 0개, 시간 변경 UPDATE 1개, 취소 CANCEL 1개", async () => {
    const first = await run();
    expect((await run()).body).toMatchObject({ createdCandidates: 0, skippedDuplicates: 1 });

    const eventRow = markRegistered(first.body.candidateIds[0]);
    pages = [
      [
        gEvent({
          id: "a",
          start: { dateTime: "2027-01-10T15:00:00+09:00", timeZone: "Asia/Seoul" },
          end: { dateTime: "2027-01-10T17:00:00+09:00", timeZone: "Asia/Seoul" },
          updated: "2026-12-05T00:00:00.000Z",
        }),
      ],
    ];
    const changed = await run();
    expect(changed.body).toMatchObject({ createdCandidates: 0, updatedCandidates: 1 });
    expect(candidates().at(-1)).toMatchObject({ change_type: "UPDATE", target_event_id: eventRow });

    pages = [[{ id: "a", iCalUID: "a@google.com", status: "cancelled", updated: "2026-12-06T00:00:00.000Z" }]];
    const cancelled = await run();
    expect(cancelled.body).toMatchObject({ cancelledEvents: 1 });
    expect(candidates().at(-1)).toMatchObject({ change_type: "CANCEL", status: "pending" });
    expect(candidates()[1]!.status).toBe("dismissed");
  });

  it("앞선 updated 자료는 건너뛴다", async () => {
    pages = [[gEvent({ id: "a", updated: "2026-12-05T00:00:00.000Z" })]];
    await run();
    pages = [[gEvent({ id: "a", location: "별관", updated: "2026-12-01T00:00:00.000Z" })]];
    expect((await run()).body).toMatchObject({ createdCandidates: 0, skippedDuplicates: 1 });
  });

  it("반복 일정의 수정된 회차는 originalStartTime으로 같은 회차를 찾는다", async () => {
    const instance = (start: string, original: string, updated: string) =>
      gEvent({
        id: `r_${original}`,
        iCalUID: "weekly@google.com",
        recurringEventId: "weekly",
        originalStartTime: { dateTime: original, timeZone: "Asia/Seoul" },
        start: { dateTime: start, timeZone: "Asia/Seoul" },
        end: { dateTime: start.replace("T14", "T15").replace("T16", "T17"), timeZone: "Asia/Seoul" },
        updated,
      });
    pages = [
      [
        instance("2027-01-04T14:00:00+09:00", "2027-01-04T14:00:00+09:00", "2026-12-01T00:00:00.000Z"),
        instance("2027-01-11T14:00:00+09:00", "2027-01-11T14:00:00+09:00", "2026-12-01T00:00:00.000Z"),
      ],
    ];
    expect((await run()).body.createdCandidates).toBe(2);
    pages = [
      [
        instance("2027-01-04T14:00:00+09:00", "2027-01-04T14:00:00+09:00", "2026-12-01T00:00:00.000Z"),
        instance("2027-01-11T16:00:00+09:00", "2027-01-11T14:00:00+09:00", "2026-12-03T00:00:00.000Z"),
      ],
    ];
    const res = await run();
    // 수정된 회차 하나만 새 후보(등록 전이므로 CREATE)이고 이전 후보는 제외된다.
    expect(res.body).toMatchObject({ createdCandidates: 1, skippedDuplicates: 1 });
    expect(candidates().map((c) => c.status)).toEqual(["pending", "dismissed", "pending"]);
  });

  describe("연결·오류", () => {
    it("Calendar 권한이 없으면 409 GOOGLE_SCOPE_NOT_GRANTED", async () => {
      seedGoogle(t, { features: ["GMAIL_READ"] });
      const res = await run();
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("GOOGLE_SCOPE_NOT_GRANTED");
      expect(google.get).not.toHaveBeenCalled();
    });

    it("연결되어 있지 않으면 409 GOOGLE_NOT_CONNECTED", async () => {
      t.db.conn.prepare("UPDATE connectors SET status = 'NOT_CONNECTED', token_ciphertext = NULL").run();
      expect((await run()).body.error.code).toBe("GOOGLE_NOT_CONNECTED");
    });

    it("429는 429 RATE_LIMITED", async () => {
      google.get.mockRejectedValue(new GoogleHttpError(429));
      const res = await run();
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("RATE_LIMITED");
    });

    it("Calendar API가 꺼져 있으면 502 GOOGLE_CALENDAR_API_ERROR와 켜는 곳을 알린다", async () => {
      google.get.mockRejectedValue(new GoogleHttpError(403, true));
      const res = await run();
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("GOOGLE_CALENDAR_API_ERROR");
      expect(res.body.error.message).toContain("Google Calendar API");
      expect(res.body.error.message).toContain("라이브러리");
    });

    it("계정마다 다른 출처를 쓴다", async () => {
      const a = await run();
      seedGoogle(t, { email: "other@example.test" });
      const b = await run();
      expect(b.body.sourceId).not.toBe(a.body.sourceId);
      expect(b.body.createdCandidates).toBe(1);
    });
  });
});
