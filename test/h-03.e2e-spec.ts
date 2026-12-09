import { randomUUID } from "node:crypto";
import request from "supertest";
import { eventAad, eventRevisionAad, type EventRevisionEnvelope } from "../src/calendar/envelopes.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { demoAiResult } from "./support/analysis.js";
import { alignClockToRealTime, approved } from "./support/approvals.js";
import { insertEvent, utc } from "./support/calendar.js";
import { demoCandidates } from "./support/candidates.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const at = (day: string, hm: string) => utc(`2026-12-${day}T${hm}:00+09:00`);

describe("H-03 승인된 일정 수정", () => {
  let t: TestApp;
  let ai: FakeAnalysisProvider;

  beforeEach(async () => {
    ai = new FakeAnalysisProvider();
    ai.analyze.mockResolvedValue(demoAiResult());
    t = await createTestApp({ imports: [fakeAiModule(ai)] });
    t.unlock();
    alignClockToRealTime(t);
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const execute = (eventId: string, approvalId: string, operationId: string = randomUUID()) =>
    http().patch(`/api/calendar/events/${eventId}`).set(AUTH).send({ approvalId, operationId });
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const personal = () =>
    insertEvent(t, {
      title: "개인 약속",
      start: at("05", "15:00"),
      end: at("05", "16:00"),
      location: "예시카페",
    });
  const moveApproval = (eventId: string, extra: object = {}) =>
    approved(t, {
      actionType: "CALENDAR_UPDATE",
      purpose: "약속 시간 변경",
      target: {
        eventId,
        eventRevision: 1,
        changes: { start: "2026-12-05T18:00:00+09:00", end: "2026-12-05T19:00:00+09:00" },
        ...extra,
      },
    });
  const calendarRevision = () =>
    (t.db.conn.prepare("SELECT value FROM app_counters WHERE name = 'calendar'").get() as { value: number }).value;
  const history = (eventId: string) =>
    t.db.conn
      .prepare(
        `SELECT r.revision, r.previous_state_ciphertext AS state, r.caused_by_candidate_id AS candidate
           FROM calendar_event_revisions r JOIN calendar_events e ON e.id = r.event_id WHERE e.public_id = ?`,
      )
      .all(eventId.slice(4)) as { revision: number; state: Buffer; candidate: number | null }[];
  const asUpdateCandidate = (candidateId: string, eventId: string) =>
    t.db.conn
      .prepare(
        `UPDATE event_candidates SET change_type = 'UPDATE', base_event_revision = 1,
                target_event_id = (SELECT id FROM calendar_events WHERE public_id = ?) WHERE public_id = ?`,
      )
      .run(eventId.slice(4), candidateId.slice(4));

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      const res = await http()
        .patch(`/api/calendar/events/EVT_${randomUUID()}`)
        .send({ approvalId: "APR_x", operationId: randomUUID() });
      expect(res.status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await execute(`EVT_${randomUUID()}`, `APR_${randomUUID()}`)).status).toBe(423);
    });

    it("본문에 changes를 넣어 보내면 400(정의되지 않은 필드)", async () => {
      const eventId = personal();
      const res = await http()
        .patch(`/api/calendar/events/${eventId}`)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: randomUUID(), changes: { title: "x" } });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const eventId = personal();
      const res = await http()
        .patch(`/api/calendar/events/${eventId}?x=1`)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: randomUUID() });
      expect(res.status).toBe(400);
    });

    it("없는 승인은 404", async () => {
      expect((await execute(personal(), `APR_${randomUUID()}`)).status).toBe(404);
    });
  });

  it("명세 예시와 같은 구조로 답한다 (바뀐 필드만 before·after)", async () => {
    const eventId = personal();
    const approvalId = await moveApproval(eventId);
    const before = calendarRevision();
    t.clock.value += 60;
    const res = await execute(eventId, approvalId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      eventId,
      revision: 2,
      changedFields: ["start", "end"],
      before: { start: "2026-12-05T15:00:00+09:00", end: "2026-12-05T16:00:00+09:00" },
      after: { start: "2026-12-05T18:00:00+09:00", end: "2026-12-05T19:00:00+09:00" },
      conflicts: [],
      fromCandidateId: null,
      calendarRevision: before + 1,
      alreadyProcessed: false,
      updatedAt: iso(t.clock.now()),
    });
    const listed = await http()
      .get("/api/calendar/events")
      .query({ start: "2026-12-05T00:00:00+09:00", end: "2026-12-06T00:00:00+09:00" })
      .set(AUTH);
    expect(listed.body.items).toEqual([
      expect.objectContaining({
        eventId,
        revision: 2,
        title: "개인 약속",
        location: "예시카페",
        start: "2026-12-05T18:00:00+09:00",
        updatedAt: iso(t.clock.now()),
      }),
    ]);
  });

  it("변경 전 상태가 이력에 남고 복호화하면 이전 값과 같다", async () => {
    const eventId = personal();
    const approvalId = await moveApproval(eventId);
    await execute(eventId, approvalId);
    const rows = history(eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revision).toBe(1);
    const state = t.app
      .get(FieldCrypto)
      .openJson<EventRevisionEnvelope>(rows[0]!.state, eventRevisionAad(eventId.slice(4), 1));
    expect(state).toEqual({
      title: "개인 약속",
      location: "예시카페",
      description: null,
      kind: "EVENT",
      startUtc: at("05", "15:00"),
      endUtc: at("05", "16:00"),
      timeZone: "Asia/Seoul",
      allDayStartOn: null,
      allDayEndOn: null,
    });
    expect(rows[0]!.state.toString("utf8")).not.toContain("개인 약속");
  });

  it("A 일정 승인으로 B 일정을 바꾸려 하면 403 SCOPE_MISMATCH", async () => {
    const a = personal();
    const b = insertEvent(t, { title: "다른 약속", start: at("06", "10:00"), end: at("06", "11:00") });
    const approvalId = await moveApproval(a);
    const res = await execute(b, approvalId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("SCOPE_MISMATCH");
  });

  it("승인 뒤 다른 변경이 먼저 반영되면 409이고 이력이 늘지 않는다", async () => {
    const eventId = personal();
    const first = await moveApproval(eventId);
    const second = await approved(t, {
      actionType: "CALENDAR_UPDATE",
      purpose: "이름 변경",
      target: { eventId, eventRevision: 1, changes: { title: "개인 약속 (변경)" } },
    });
    expect((await execute(eventId, first)).status).toBe(200);
    const res = await execute(eventId, second);
    expect(res.status).toBe(409);
    expect(history(eventId)).toHaveLength(1);
  });

  it("무효화 없이 일정 버전이 바뀌어도 덮어쓰지 않는다 (409 STALE_REVISION)", async () => {
    const eventId = personal();
    const approvalId = await moveApproval(eventId);
    const payload = t.app
      .get(FieldCrypto)
      .sealJson({ title: "개인 약속", location: "예시카페", description: null }, eventAad(eventId.slice(4), 2));
    t.db.conn
      .prepare("UPDATE calendar_events SET revision = 2, payload_ciphertext = ? WHERE public_id = ?")
      .run(payload, eventId.slice(4));
    const res = await execute(eventId, approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_REVISION");
    expect(history(eventId)).toHaveLength(0);
  });

  it("바뀐 시간이 겹치면 allowConflict=false는 409, true는 conflicts와 함께 반영", async () => {
    const eventId = personal();
    const other = insertEvent(t, { title: "저녁 약속", start: at("05", "18:30"), end: at("05", "20:00") });
    const blocked = await moveApproval(eventId);
    const res = await execute(eventId, blocked);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CALENDAR_CONFLICT");
    expect(history(eventId)).toHaveLength(0);

    const allowed = await moveApproval(eventId, { allowConflict: true });
    const ok = await execute(eventId, allowed);
    expect(ok.status).toBe(200);
    expect(ok.body.conflicts).toEqual([
      {
        eventId: other,
        candidateId: null,
        title: "저녁 약속",
        start: "2026-12-05T18:30:00+09:00",
        end: "2026-12-05T20:00:00+09:00",
        overlapMinutes: 30,
      },
    ]);
  });

  it("변경 안내 후보를 반영하면 후보는 REGISTERED이고 이 일정을 가리킨다", async () => {
    const d = await demoCandidates(t);
    const eventId = personal();
    asUpdateCandidate(d.event, eventId);
    const approvalId = await approved(t, {
      actionType: "CALENDAR_UPDATE",
      purpose: "변경 안내 반영",
      target: { eventId, eventRevision: 1, fromCandidateId: d.event, candidateRevision: 1, allowConflict: true },
    });
    const res = await execute(eventId, approvalId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(
      expect.objectContaining({
        changedFields: ["title", "start", "end", "location"],
        after: {
          title: "직무교육",
          start: "2026-12-05T14:00:00+09:00",
          end: "2026-12-05T17:00:00+09:00",
          location: null,
        },
        fromCandidateId: d.event,
      }),
    );
    const detail = (await http().get(`/api/event-candidates/${d.event}`).set(AUTH)).body;
    expect(detail).toEqual(expect.objectContaining({ status: "REGISTERED", registeredEventId: eventId }));
    expect(history(eventId)[0]!.candidate).not.toBeNull();
    const linked = t.db.conn
      .prepare(
        `SELECT e.public_id FROM calendar_source_items s JOIN event_candidates c ON c.source_item_id = s.id
           JOIN calendar_events e ON e.id = s.linked_event_id WHERE c.public_id = ?`,
      )
      .get(d.event.slice(4)) as { public_id: string };
    expect(`EVT_${linked.public_id}`).toBe(eventId);
  });

  it("더 새로운 변경 안내가 수집되면 옛 후보는 반영되지 않는다", async () => {
    const d = await demoCandidates(t);
    const eventId = personal();
    asUpdateCandidate(d.event, eventId);
    const approvalId = await approved(t, {
      actionType: "CALENDAR_UPDATE",
      purpose: "변경 안내 반영",
      target: { eventId, eventRevision: 1, fromCandidateId: d.event, candidateRevision: 1, allowConflict: true },
    });
    t.db.conn
      .prepare(
        `UPDATE calendar_source_items SET latest_version_key = 'newer'
          WHERE id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?)`,
      )
      .run(d.event.slice(4));
    const res = await execute(eventId, approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_REVISION");
    expect(history(eventId)).toHaveLength(0);
  });

  it("같은 operationId 재요청은 200 alreadyProcessed, 이력은 그대로", async () => {
    const eventId = personal();
    const approvalId = await moveApproval(eventId);
    const operationId = randomUUID();
    const first = await execute(eventId, approvalId, operationId);
    const again = await execute(eventId, approvalId, operationId);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ ...first.body, alreadyProcessed: true });
    expect(history(eventId)).toHaveLength(1);
  });

  it("수정하면 이 일정을 고정한 다른 승인이 INVALIDATED", async () => {
    const eventId = personal();
    const first = await moveApproval(eventId);
    const other = await approved(t, {
      actionType: "CALENDAR_DELETE",
      purpose: "삭제",
      target: { eventId, eventRevision: 1 },
    });
    await execute(eventId, first);
    const detail = (await http().get(`/api/approvals/${other}`).set(AUTH)).body;
    expect(detail.status).toBe("INVALIDATED");
    expect((await http().get(`/api/approvals/${first}`).set(AUTH)).body).toEqual(
      expect.objectContaining({ status: "COMPLETED", invalidatedReason: null }),
    );
  });
});
