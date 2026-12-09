import { randomUUID } from "node:crypto";
import request from "supertest";
import { demoAiResult } from "./support/analysis.js";
import { insertEvent, utc } from "./support/calendar.js";
import { candidateRowId, cloneCandidate, demoCandidates, rewriteEnvelope } from "./support/candidates.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/event-candidates/checks";
const at = (day: string, hm: string) => utc(`2026-12-${day}T${hm}:00+09:00`);

describe("G-06 일정 충돌·중복 확인", () => {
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
  const check = (candidateIds: string[]) => http().post(URL).set(AUTH).send({ candidateIds });
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  interface CheckResult {
    candidateId: string;
    verdict: string;
    duplicates: { eventId: string | null; candidateId: string | null; reason: string }[];
    conflicts: { eventId: string | null; candidateId: string | null; overlapMinutes: number }[];
  }
  const resultOf = (res: request.Response, id: string) =>
    (res.body.results as CheckResult[]).find((r) => r.candidateId === id)!;
  const eventRowId = (eventId: string) =>
    (t.db.conn.prepare("SELECT id FROM calendar_events WHERE public_id = ?").get(eventId.slice(4)) as { id: number })
      .id;
  const linkSourceItem = (candidateId: string, eventId: string) =>
    t.db.conn
      .prepare(
        `UPDATE calendar_source_items SET linked_event_id = ?
          WHERE id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?)`,
      )
      .run(eventRowId(eventId), candidateId.slice(4));
  const personal = () => insertEvent(t, { title: "개인 약속", start: at("05", "15:00"), end: at("05", "16:00") });

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect(
        (
          await http()
            .post(URL)
            .send({ candidateIds: ["CND_x"] })
        ).status,
      ).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      const d = await demoCandidates(t);
      t.keys.close();
      expect((await check([d.event])).status).toBe(423);
    });

    it.each([
      ["빈 목록", { candidateIds: [] }],
      ["51개", { candidateIds: Array.from({ length: 51 }, (_, i) => `CND_${i}`) }],
      ["같은 ID 두 번", { candidateIds: ["CND_a", "CND_a"] }],
      ["정의되지 않은 필드", { candidateIds: ["CND_a"], force: true }],
      ["candidateIds 없음", {}],
    ])("%s는 400", async (_name, body) => {
      const res = await http().post(URL).set(AUTH).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      expect(
        (
          await http()
            .post(`${URL}?x=1`)
            .set(AUTH)
            .send({ candidateIds: ["CND_a"] })
        ).status,
      ).toBe(400);
    });

    it("없는 후보가 하나라도 있으면 404이고 아무것도 저장하지 않는다", async () => {
      const d = await demoCandidates(t);
      const res = await check([d.event, `CND_${randomUUID()}`]);
      expect(res.status).toBe(404);
      const row = t.db.conn
        .prepare("SELECT last_check_ciphertext FROM event_candidates WHERE public_id = ?")
        .get(d.event.slice(4)) as { last_check_ciphertext: Buffer | null };
      expect(row.last_check_ciphertext).toBeNull();
    });
  });

  it("시연: 마감 OK, 교육 CONFLICT(60분). 명세 예시와 같은 구조", async () => {
    const d = await demoCandidates(t);
    const eventId = personal();
    t.clock.value += 120;
    const res = await check([d.deadline, d.event]);
    expect(res.status).toBe(200);
    const counter = t.db.conn.prepare("SELECT value FROM app_counters WHERE name = 'calendar'").get() as {
      value: number;
    };
    expect(res.body).toEqual({
      checkedAt: iso(t.clock.now()),
      calendarRevision: counter.value,
      results: [
        { candidateId: d.deadline, candidateRevision: 1, verdict: "OK", duplicates: [], conflicts: [] },
        {
          candidateId: d.event,
          candidateRevision: 1,
          verdict: "CONFLICT",
          duplicates: [],
          conflicts: [
            {
              eventId,
              candidateId: null,
              title: "개인 약속",
              start: "2026-12-05T15:00:00+09:00",
              end: "2026-12-05T16:00:00+09:00",
              overlapMinutes: 60,
            },
          ],
        },
      ],
    });
  });

  it("결과를 lastCheck에 저장하고 후보 revision은 올리지 않는다", async () => {
    const d = await demoCandidates(t);
    const eventId = personal();
    await check([d.event]);
    const detail = (await http().get(`/api/event-candidates/${d.event}`).set(AUTH)).body;
    expect(detail.revision).toBe(1);
    expect(detail.lastCheck).toEqual({
      verdict: "CONFLICT",
      checkedAt: iso(t.clock.now()),
      duplicates: [],
      conflicts: [
        {
          eventId,
          candidateId: null,
          title: "개인 약속",
          start: "2026-12-05T15:00:00+09:00",
          end: "2026-12-05T16:00:00+09:00",
          overlapMinutes: 60,
        },
      ],
    });
  });

  it("14~15시와 15~16시는 충돌이 아니다", async () => {
    const d = await demoCandidates(t);
    personal();
    const patched = await http()
      .patch(`/api/event-candidates/${d.event}`)
      .set(AUTH)
      .send({ revision: 1, start: "2026-12-05T14:00:00+09:00", end: "2026-12-05T15:00:00+09:00" });
    expect(patched.status).toBe(200);
    expect(resultOf(await check([d.event]), d.event).verdict).toBe("OK");
  });

  it("요청한 두 후보가 겹치면 양쪽 모두 CONFLICT이고 서로의 candidateId가 나온다", async () => {
    const a = await demoCandidates(t);
    const b = await demoCandidates(t);
    const res = await check([a.event, b.event]);
    expect(resultOf(res, a.event)).toEqual(
      expect.objectContaining({
        verdict: "CONFLICT",
        conflicts: [expect.objectContaining({ eventId: null, candidateId: b.event, overlapMinutes: 180 })],
      }),
    );
    expect(resultOf(res, b.event).conflicts).toEqual([expect.objectContaining({ candidateId: a.event })]);
  });

  it("같은 후보를 한 건씩 따로 검사하면 후보끼리의 충돌은 나오지 않는다", async () => {
    const a = await demoCandidates(t);
    const b = await demoCandidates(t);
    expect(resultOf(await check([a.event]), a.event).verdict).toBe("OK");
    expect(resultOf(await check([b.event]), b.event).verdict).toBe("OK");
  });

  it("요청 안에서 서로 중복인 두 후보는 DUPLICATE이고 conflicts에 서로가 없다", async () => {
    const d = await demoCandidates(t);
    const twin = cloneCandidate(t, d.event);
    const res = await check([d.event, twin]);
    expect(resultOf(res, d.event)).toEqual(
      expect.objectContaining({
        verdict: "DUPLICATE",
        duplicates: [{ eventId: null, candidateId: twin, reason: "SAME_SOURCE_AND_TIME" }],
        conflicts: [],
      }),
    );
    expect(resultOf(res, twin)).toEqual(
      expect.objectContaining({
        verdict: "DUPLICATE",
        duplicates: [{ eventId: null, candidateId: d.event, reason: "SAME_SOURCE_AND_TIME" }],
        conflicts: [],
      }),
    );
  });

  it("마감 시각이 다른 일정 안에 있어도 충돌이 아니다", async () => {
    const d = await demoCandidates(t);
    insertEvent(t, { title: "저녁 약속", start: at("04", "17:00"), end: at("04", "19:00") });
    expect(resultOf(await check([d.deadline]), d.deadline).verdict).toBe("OK");
  });

  it("제목이 같은 다른 출처 일정은 중복이 아니다 (시간이 겹치면 충돌)", async () => {
    const d = await demoCandidates(t);
    insertEvent(t, { title: "직무교육", start: at("05", "14:00"), end: at("05", "17:00") });
    const r = resultOf(await check([d.event]), d.event);
    expect(r.verdict).toBe("CONFLICT");
    expect(r.duplicates).toEqual([]);
  });

  it("제목이 달라도 같은 UID에 연결된 일정은 중복이다", async () => {
    const d = await demoCandidates(t);
    rewriteEnvelope(t, d.event, { externalUid: "uid-0001@example.test" });
    const eventId = insertEvent(t, { title: "다른 이름", start: at("06", "10:00"), end: at("06", "11:00") });
    linkSourceItem(d.event, eventId);
    expect(resultOf(await check([d.event]), d.event)).toEqual(
      expect.objectContaining({
        verdict: "DUPLICATE",
        duplicates: [{ eventId, candidateId: null, reason: "SAME_EXTERNAL_UID" }],
      }),
    );
  });

  it("같은 출처 항목에 연결된 일정은 UID가 없으면 SAME_SOURCE_AND_TIME", async () => {
    const d = await demoCandidates(t);
    const eventId = insertEvent(t, { title: "직무교육", start: at("05", "14:00"), end: at("05", "17:00") });
    linkSourceItem(d.event, eventId);
    const r = resultOf(await check([d.event]), d.event);
    expect(r.duplicates).toEqual([{ eventId, candidateId: null, reason: "SAME_SOURCE_AND_TIME" }]);
    expect(r.conflicts).toEqual([]);
  });

  it("같은 출처의 다른 후보에서 등록된 같은 시간 일정은 중복이다", async () => {
    const d = await demoCandidates(t);
    const twin = cloneCandidate(t, d.event);
    const eventId = insertEvent(t, {
      title: "직무교육",
      start: at("05", "14:00"),
      end: at("05", "17:00"),
      originCandidateRowId: candidateRowId(t, twin),
    });
    expect(resultOf(await check([d.event]), d.event)).toEqual(
      expect.objectContaining({
        verdict: "DUPLICATE",
        duplicates: [{ eventId, candidateId: null, reason: "SAME_SOURCE_AND_TIME" }],
        conflicts: [],
      }),
    );
  });

  it("이미 등록된 후보는 ALREADY_REGISTERED", async () => {
    const d = await demoCandidates(t);
    const eventId = insertEvent(t, { title: "직무교육", start: at("05", "14:00"), end: at("05", "17:00") });
    t.db.conn
      .prepare(
        "UPDATE event_candidates SET status = 'applied', reviewed_at = 1, result_event_id = ? WHERE public_id = ?",
      )
      .run(eventRowId(eventId), d.event.slice(4));
    expect(resultOf(await check([d.event]), d.event)).toEqual(
      expect.objectContaining({
        verdict: "DUPLICATE",
        duplicates: [{ eventId, candidateId: null, reason: "ALREADY_REGISTERED" }],
      }),
    );
  });

  it("종일 일정과 같은 날 일정은 충돌", async () => {
    const d = await demoCandidates(t);
    const eventId = insertEvent(t, {
      title: "연차",
      start: at("05", "00:00"),
      end: at("06", "00:00"),
      allDayStartOn: "2026-12-05",
      allDayEndOn: "2026-12-06",
    });
    expect(resultOf(await check([d.event]), d.event).conflicts).toEqual([
      expect.objectContaining({ eventId, start: "2026-12-05", end: "2026-12-06", overlapMinutes: 180 }),
    ]);
  });

  it("삭제된 일정은 중복·충돌 대상이 아니다", async () => {
    const d = await demoCandidates(t);
    const removed = insertEvent(t, {
      title: "개인 약속",
      start: at("05", "15:00"),
      end: at("05", "16:00"),
      deletedAt: t.clock.now(),
    });
    linkSourceItem(d.event, removed);
    expect(resultOf(await check([d.event]), d.event)).toEqual(
      expect.objectContaining({ verdict: "OK", duplicates: [], conflicts: [] }),
    );
  });

  it("확인이 필요한 후보는 충돌이 있어도 NEEDS_CONFIRMATION", async () => {
    const d = await demoCandidates(t);
    personal();
    t.db.conn
      .prepare(`UPDATE event_candidates SET confirmation_reasons = '["EVIDENCE_WEAK"]' WHERE public_id = ?`)
      .run(d.event.slice(4));
    const r = resultOf(await check([d.event]), d.event);
    expect(r.verdict).toBe("NEEDS_CONFIRMATION");
    expect(r.conflicts).toHaveLength(1);
  });

  it("UPDATE 후보는 대상 일정과 충돌·중복으로 보지 않는다", async () => {
    const d = await demoCandidates(t);
    const target = insertEvent(t, { title: "직무교육", start: at("05", "13:00"), end: at("05", "16:00") });
    t.db.conn
      .prepare(
        "UPDATE event_candidates SET change_type = 'UPDATE', target_event_id = ?, base_event_revision = 1 WHERE public_id = ?",
      )
      .run(eventRowId(target), d.event.slice(4));
    linkSourceItem(d.event, target);
    expect(resultOf(await check([d.event]), d.event)).toEqual(
      expect.objectContaining({ verdict: "OK", duplicates: [], conflicts: [] }),
    );
  });
});
