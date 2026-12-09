import { randomUUID } from "node:crypto";
import request from "supertest";
import { alignClockToRealTime, approved } from "./support/approvals.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/event-candidates";

describe("G-07 일정 후보 직접 만들기", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const create = (body: object) => http().post(URL).set(AUTH).send(body);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const meeting = {
    title: "팀 회의",
    start: "2026-12-10T10:00:00+09:00",
    end: "2026-12-10T11:00:00+09:00",
    allDay: false,
    timeZone: "Asia/Seoul",
    location: "회의실",
  };

  it("201이고 G-04와 같은 구조, origin은 MANUAL이다", async () => {
    const res = await create(meeting);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      candidateId: expect.stringMatching(/^CND_/),
      revision: 1,
      kind: "EVENT",
      changeType: "CREATE",
      title: "팀 회의",
      start: "2026-12-10T10:00:00+09:00",
      end: "2026-12-10T11:00:00+09:00",
      allDay: false,
      timeZone: "Asia/Seoul",
      location: "회의실",
      status: "PENDING_REVIEW",
      needsConfirmation: false,
      confirmationReasons: [],
      origin: { type: "MANUAL", sourceId: null, analysisId: null, importId: null },
      relatedEventId: null,
      registeredEventId: null,
      description: null,
      evidence: [],
      externalUid: null,
      diff: null,
      lastCheck: null,
      history: [{ revision: 1, changedBy: "USER", changedAt: iso(t.clock.now()) }],
      createdAt: iso(t.clock.now()),
    });
    const detail = await http().get(`${URL}/${res.body.candidateId}`).set(AUTH);
    expect(detail.body).toEqual(res.body);
  });

  it("종일 일정과 마감을 만든다", async () => {
    const allDay = await create({
      title: "직무교육",
      start: "2026-12-05",
      end: "2026-12-06",
      allDay: true,
      timeZone: "Asia/Seoul",
    });
    expect(allDay.status).toBe(201);
    expect(allDay.body).toMatchObject({ allDay: true, start: "2026-12-05", end: "2026-12-06", kind: "EVENT" });
    const deadline = await create({
      title: "신청서 제출",
      kind: "DEADLINE",
      start: "2026-12-03T18:00:00+09:00",
      allDay: false,
      timeZone: "Asia/Seoul",
    });
    expect(deadline.status).toBe(201);
    expect(deadline.body).toMatchObject({ kind: "DEADLINE", end: null });
  });

  it("같은 내용을 두 번 만들면 후보가 두 개이고 목록에 나온다", async () => {
    const a = (await create(meeting)).body.candidateId as string;
    const b = (await create(meeting)).body.candidateId as string;
    expect(a).not.toBe(b);
    const list = await http().get(URL).set(AUTH);
    expect((list.body.items as { candidateId: string }[]).map((i) => i.candidateId).sort()).toEqual([a, b].sort());
  });

  it("만든 후보는 승인(E-01 → E-03)을 거쳐 H-01로 등록된다", async () => {
    alignClockToRealTime(t);
    const candidateId = (await create(meeting)).body.candidateId as string;
    const approvalId = await approved(t, {
      actionType: "CALENDAR_CREATE",
      purpose: "팀 회의 등록",
      target: { candidates: [{ candidateId, revision: 1, allowConflict: false }] },
    });
    const res = await http().post("/api/calendar/events").set(AUTH).send({ approvalId, operationId: randomUUID() });
    expect(res.status).toBe(201);
    const detail = await http().get(`${URL}/${candidateId}`).set(AUTH);
    expect(detail.body.status).toBe("REGISTERED");
  });

  it.each([
    ["제목 없음", { ...meeting, title: "" }],
    ["시작 없음", { ...meeting, start: undefined }],
    ["종료가 시작보다 빠름", { ...meeting, end: "2026-12-10T09:00:00+09:00" }],
    ["종일인데 시각", { ...meeting, allDay: true }],
    ["시간대 없음", { ...meeting, timeZone: undefined }],
    ["정의되지 않은 필드", { ...meeting, sourceId: "SRC_1" }],
    ["없는 종류", { ...meeting, kind: "MEETING" }],
  ])("%s이면 400", async (_name, body) => {
    const res = await create(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("잠금 중이면 423", async () => {
    t.keys.close();
    expect((await create(meeting)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    expect((await http().post(URL).send(meeting)).status).toBe(401);
  });
});
