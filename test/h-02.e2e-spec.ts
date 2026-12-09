import { randomUUID } from "node:crypto";
import request from "supertest";
import { DEMO_MAIL, demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { insertEvent, utc } from "./support/calendar.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/calendar/events";
const DEC = { start: "2026-12-01T00:00:00+09:00", end: "2026-12-31T23:59:59+09:00" };

describe("H-02 로컬 일정 조회", () => {
  let t: TestApp;
  let ai: FakeAnalysisProvider;

  beforeEach(async () => {
    ai = new FakeAnalysisProvider();
    ai.analyze.mockResolvedValue(demoAiResult());
    t = await createTestApp({ imports: [fakeAiModule(ai)] });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const find = (query: Record<string, string | number>) => http().get(URL).query(query).set(AUTH);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const titles = (res: request.Response) => (res.body.items as { title: string }[]).map((i) => i.title);

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(URL).query(DEC)).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await find(DEC)).status).toBe(423);
    });

    it.each([
      ["정의되지 않은 쿼리", { ...DEC, color: "red" }],
      ["start 없음", { end: DEC.end }],
      ["오프셋 없는 시각", { start: "2026-12-01T00:00:00", end: DEC.end }],
      ["end <= start", { start: DEC.end, end: DEC.start }],
      ["1년이 넘는 기간", { start: "2026-01-01T00:00:00+09:00", end: "2027-01-02T00:00:01+09:00" }],
      ["잘못된 종류", { ...DEC, kind: "MEETING" }],
      ["limit 0", { ...DEC, limit: 0 }],
    ])("%s는 400", async (_name, query) => {
      const res = await find(query);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("쿼리의 +가 공백으로 바뀌어 들어오면 400", async () => {
      const res = await http().get(`${URL}?start=2026-12-01T00:00:00+09:00&end=2026-12-31T23:59:59+09:00`).set(AUTH);
      expect(res.status).toBe(400);
    });
  });

  it("명세 예시와 같은 구조로 답한다 (시드 일정은 MANUAL)", async () => {
    const created = t.clock.now();
    const eventId = insertEvent(t, {
      title: "개인 약속",
      start: utc("2026-12-05T15:00:00+09:00"),
      end: utc("2026-12-05T16:00:00+09:00"),
    });
    const res = await find(DEC);
    expect(res.status).toBe(200);
    const counter = t.db.conn.prepare("SELECT value FROM app_counters WHERE name = 'calendar'").get() as {
      value: number;
    };
    expect(res.body).toEqual({
      items: [
        {
          eventId,
          revision: 1,
          kind: "EVENT",
          title: "개인 약속",
          start: "2026-12-05T15:00:00+09:00",
          end: "2026-12-05T16:00:00+09:00",
          allDay: false,
          timeZone: "Asia/Seoul",
          location: null,
          description: null,
          origin: { type: "MANUAL", candidateId: null, sourceId: null, externalUid: null },
          createdAt: iso(created),
          updatedAt: iso(created),
        },
      ],
      calendarRevision: counter.value,
      nextCursor: null,
    });
  });

  it("기간 경계에 걸친 일정은 나오고 딱 맞닿은 일정·지운 일정은 나오지 않는다", async () => {
    const at = (h: string) => utc(`2026-12-05T${h}:00+09:00`);
    insertEvent(t, { title: "걸침", start: at("14:00"), end: at("15:30") });
    insertEvent(t, { title: "앞에 맞닿음", start: at("14:00"), end: at("15:00") });
    insertEvent(t, { title: "뒤에 맞닿음", start: at("16:00"), end: at("17:00") });
    insertEvent(t, { title: "안쪽", start: at("15:10"), end: at("15:20") });
    insertEvent(t, { title: "지움", start: at("15:00"), end: at("16:00"), deletedAt: t.clock.now() });
    const res = await find({ start: "2026-12-05T15:00:00+09:00", end: "2026-12-05T16:00:00+09:00" });
    expect(titles(res)).toEqual(["걸침", "안쪽"]);
  });

  it("서머타임이 있는 시간대의 전환일에도 왕복 변환이 같다", async () => {
    insertEvent(t, {
      title: "전환일 회의",
      timeZone: "America/New_York",
      start: utc("2026-03-08T01:30:00-05:00"),
      end: utc("2026-03-08T03:30:00-04:00"),
    });
    const res = await find({ start: "2026-03-07T00:00:00-05:00", end: "2026-03-09T00:00:00-04:00" });
    expect(res.body.items[0]).toEqual(
      expect.objectContaining({
        start: "2026-03-08T01:30:00-05:00",
        end: "2026-03-08T03:30:00-04:00",
        timeZone: "America/New_York",
      }),
    );
  });

  it("종일 하루 일정의 end는 다음 날, DEADLINE의 end는 null", async () => {
    insertEvent(t, {
      title: "종일",
      start: utc("2026-12-05T00:00:00+09:00"),
      end: utc("2026-12-06T00:00:00+09:00"),
      allDayStartOn: "2026-12-05",
      allDayEndOn: "2026-12-06",
    });
    insertEvent(t, {
      title: "마감",
      kind: "DEADLINE",
      start: utc("2026-12-04T18:00:00+09:00"),
      end: utc("2026-12-04T18:01:00+09:00"),
    });
    const res = await find(DEC);
    expect(res.body.items).toEqual([
      expect.objectContaining({ title: "마감", kind: "DEADLINE", start: "2026-12-04T18:00:00+09:00", end: null }),
      expect.objectContaining({ title: "종일", allDay: true, start: "2026-12-05", end: "2026-12-06" }),
    ]);
  });

  it("후보로 등록한 일정은 CANDIDATE", async () => {
    const { analysisId, sourceId } = await startAnalysis(t, `${DEMO_MAIL}\n\n${randomUUID()}`);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    const candidate = t.db.conn
      .prepare(
        `SELECT c.id, c.public_id FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
          WHERE a.public_id = ? AND c.kind = 'EVENT'`,
      )
      .get(analysisId.slice(4)) as { id: number; public_id: string };
    const eventId = insertEvent(t, {
      title: "직무교육",
      start: utc("2026-12-05T14:00:00+09:00"),
      end: utc("2026-12-05T17:00:00+09:00"),
      location: "예시교육원 3층",
      description: "사전 과제 지참",
      originCandidateRowId: candidate.id,
    });
    const res = await find(DEC);
    expect(res.body.items[0]).toEqual(
      expect.objectContaining({
        eventId,
        location: "예시교육원 3층",
        description: "사전 과제 지참",
        origin: { type: "CANDIDATE", candidateId: `CND_${candidate.public_id}`, sourceId, externalUid: null },
      }),
    );
  });

  it("종류와 제목 검색어로 거른다", async () => {
    const at = (d: string) => utc(`2026-12-${d}T10:00:00+09:00`);
    insertEvent(t, { title: "직무교육", start: at("05"), end: at("05") + 3600 });
    insertEvent(t, { title: "개인 약속", start: at("06"), end: at("06") + 3600 });
    insertEvent(t, { title: "교육 서류 마감", kind: "DEADLINE", start: at("04"), end: at("04") + 60 });
    expect(titles(await find({ ...DEC, keyword: "교육" }))).toEqual(["교육 서류 마감", "직무교육"]);
    expect(titles(await find({ ...DEC, kind: "DEADLINE" }))).toEqual(["교육 서류 마감"]);
    expect(titles(await find({ ...DEC, kind: "EVENT", keyword: "교육" }))).toEqual(["직무교육"]);
  });

  it("시작 시각 순으로 커서를 따라 끝까지 읽는다", async () => {
    for (let d = 10; d >= 1; d--) {
      const start = utc(`2026-12-${String(d).padStart(2, "0")}T09:00:00+09:00`);
      insertEvent(t, { title: `일정 ${d}`, start, end: start + 1800 });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await find({ ...DEC, keyword: "일정", limit: 3, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      seen.push(...titles(res));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(Array.from({ length: 10 }, (_, i) => `일정 ${i + 1}`));

    const first = await find({ ...DEC, limit: 3 });
    const other = await find({ ...DEC, kind: "EVENT", limit: 3, cursor: first.body.nextCursor });
    expect(other.status).toBe(400);
  });
});
