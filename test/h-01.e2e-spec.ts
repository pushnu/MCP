import { randomUUID } from "node:crypto";
import request from "supertest";
import { demoAiResult } from "./support/analysis.js";
import { alignClockToRealTime, approved } from "./support/approvals.js";
import { insertEvent, utc } from "./support/calendar.js";
import { demoCandidates, type DemoCandidates } from "./support/candidates.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/calendar/events";
const at = (day: string, hm: string) => utc(`2026-12-${day}T${hm}:00+09:00`);

describe("H-01 승인된 일정 등록", () => {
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
  const execute = (approvalId: string, operationId: string = randomUUID()) =>
    http().post(URL).set(AUTH).send({ approvalId, operationId });
  const createBody = (candidates: { candidateId: string; allowConflict: boolean }[]) => ({
    actionType: "CALENDAR_CREATE",
    purpose: "직무교육 일정 등록",
    target: { candidates: candidates.map((c) => ({ ...c, revision: 1 })) },
  });
  const demoApproval = (d: DemoCandidates, eventAllowConflict: boolean) =>
    approved(
      t,
      createBody([
        { candidateId: d.deadline, allowConflict: false },
        { candidateId: d.event, allowConflict: eventAllowConflict },
      ]),
    );
  const personal = () => insertEvent(t, { title: "개인 약속", start: at("05", "15:00"), end: at("05", "16:00") });
  const activeEvents = () =>
    (t.db.conn.prepare("SELECT count(*) AS n FROM calendar_events WHERE deleted_at IS NULL").get() as { n: number }).n;
  const calendarRevision = () =>
    (t.db.conn.prepare("SELECT value FROM app_counters WHERE name = 'calendar'").get() as { value: number }).value;
  const candidate = async (id: string) => (await http().get(`/api/event-candidates/${id}`).set(AUTH)).body;
  const approvalStatus = (approvalId: string) =>
    (
      t.db.conn.prepare("SELECT status FROM approvals WHERE public_id = ?").get(approvalId.slice(4)) as {
        status: string;
      }
    ).status;

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().post(URL).send({ approvalId: "APR_x", operationId: randomUUID() })).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await execute(`APR_${randomUUID()}`)).status).toBe(423);
    });

    it.each([
      ["operationId가 UUID가 아님", { approvalId: "APR_x", operationId: "op-1" }],
      ["approvalId 없음", { operationId: randomUUID() }],
      ["정의되지 않은 필드", { approvalId: "APR_x", operationId: randomUUID(), candidates: [] }],
    ])("%s는 400", async (_name, body) => {
      const res = await http().post(URL).set(AUTH).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const res = await http()
        .post(`${URL}?x=1`)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: randomUUID() });
      expect(res.status).toBe(400);
    });

    it("없는 승인은 404", async () => {
      expect((await execute(`APR_${randomUUID()}`)).status).toBe(404);
    });
  });

  it("시연: 마감과 교육(allowConflict=true) 등록 201, 교육은 conflictAcknowledged=true", async () => {
    const d = await demoCandidates(t);
    personal();
    const approvalId = await demoApproval(d, true);
    const before = calendarRevision();
    const res = await execute(approvalId);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      approvalId,
      results: [
        {
          candidateId: d.deadline,
          status: "CREATED",
          eventId: expect.stringMatching(/^EVT_/),
          conflictAcknowledged: false,
          reason: null,
        },
        {
          candidateId: d.event,
          status: "CREATED",
          eventId: expect.stringMatching(/^EVT_/),
          conflictAcknowledged: true,
          reason: null,
        },
      ],
      createdCount: 2,
      calendarRevision: before + 1,
      alreadyProcessed: false,
    });
    expect(calendarRevision()).toBe(before + 1);
    expect(approvalStatus(approvalId)).toBe("COMPLETED");

    const eventId = res.body.results[1].eventId as string;
    expect(await candidate(d.event)).toEqual(
      expect.objectContaining({ status: "REGISTERED", registeredEventId: eventId }),
    );
    const listed = await http()
      .get("/api/calendar/events")
      .query({ start: "2026-12-01T00:00:00+09:00", end: "2026-12-31T00:00:00+09:00" })
      .set(AUTH);
    expect(listed.body.items.find((i: { eventId: string }) => i.eventId === eventId)).toEqual(
      expect.objectContaining({
        title: "직무교육",
        start: "2026-12-05T14:00:00+09:00",
        end: "2026-12-05T17:00:00+09:00",
        origin: expect.objectContaining({ type: "CANDIDATE", candidateId: d.event, sourceId: d.sourceId }),
      }),
    );
    const logs = t.db.conn.prepare("SELECT action, result FROM audit_logs WHERE action = 'EVENT_CREATED'").all();
    expect(logs).toEqual([
      { action: "EVENT_CREATED", result: "SUCCEEDED" },
      { action: "EVENT_CREATED", result: "SUCCEEDED" },
    ]);
  });

  it("allowConflict=false면 교육만 BLOCKED_CONFLICT, 207", async () => {
    const d = await demoCandidates(t);
    const personalId = personal();
    const approvalId = await demoApproval(d, false);
    const res = await execute(approvalId);
    expect(res.status).toBe(207);
    expect(res.body.createdCount).toBe(1);
    expect(res.body.results[1]).toEqual({
      candidateId: d.event,
      status: "BLOCKED_CONFLICT",
      eventId: null,
      conflictAcknowledged: false,
      reason: `${personalId} 개인 약속과 60분 겹침`,
    });
    expect((await candidate(d.event)).status).toBe("PENDING_REVIEW");
  });

  it("전부 막히면 409이고 승인·후보·캘린더가 그대로라 다시 시도할 수 있다", async () => {
    const d = await demoCandidates(t);
    const personalId = personal();
    const approvalId = await approved(t, createBody([{ candidateId: d.event, allowConflict: false }]));
    const before = { events: activeEvents(), revision: calendarRevision() };
    const res = await execute(approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CALENDAR_CONFLICT");
    expect(res.body.error.details.results).toEqual([
      expect.objectContaining({ candidateId: d.event, status: "BLOCKED_CONFLICT", eventId: null }),
    ]);
    expect(approvalStatus(approvalId)).toBe("APPROVED");
    expect({ events: activeEvents(), revision: calendarRevision() }).toEqual(before);
    expect((await candidate(d.event)).status).toBe("PENDING_REVIEW");
    expect(t.db.conn.prepare("SELECT count(*) AS n FROM operations").get()).toEqual({ n: 0 });

    t.db.conn.prepare("UPDATE calendar_events SET deleted_at = 1 WHERE public_id = ?").run(personalId.slice(4));
    const retry = await execute(approvalId);
    expect(retry.status).toBe(201);
  });

  it("한 요청의 두 후보가 서로 겹치면 두 번째가 충돌로 판정된다", async () => {
    const a = await demoCandidates(t);
    const b = await demoCandidates(t);
    const approvalId = await approved(
      t,
      createBody([
        { candidateId: a.event, allowConflict: false },
        { candidateId: b.event, allowConflict: false },
      ]),
    );
    const res = await execute(approvalId);
    expect(res.status).toBe(207);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["CREATED", "BLOCKED_CONFLICT"]);
    expect(res.body.results[1].reason).toBe(`${res.body.results[0].eventId} 직무교육과 180분 겹침`);
  });

  it("같은 operationId 재요청은 200, 일정 수는 그대로", async () => {
    const d = await demoCandidates(t);
    const approvalId = await demoApproval(d, false);
    const operationId = randomUUID();
    const first = await execute(approvalId, operationId);
    expect(first.status).toBe(201);
    const count = activeEvents();
    const again = await execute(approvalId, operationId);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ ...first.body, alreadyProcessed: true });
    expect(activeEvents()).toBe(count);
  });

  it("다른 operationId로 완료된 승인을 다시 쓰면 403", async () => {
    const d = await demoCandidates(t);
    const approvalId = await demoApproval(d, false);
    expect((await execute(approvalId)).status).toBe(201);
    const res = await execute(approvalId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("APPROVAL_REQUIRED");
  });

  it("승인 뒤 후보를 고치면 실행되지 않는다", async () => {
    const d = await demoCandidates(t);
    const approvalId = await demoApproval(d, false);
    const patched = await http()
      .patch(`/api/event-candidates/${d.event}`)
      .set(AUTH)
      .send({ revision: 1, title: "직무교육 (예시교육원)" });
    expect(patched.body.invalidatedApprovals).toEqual([approvalId]);
    const res = await execute(approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_APPROVAL");
    expect((await candidate(d.deadline)).status).toBe("PENDING_REVIEW");
  });

  it("같은 출처 항목이 이미 일정에 연결돼 있으면 SKIPPED_DUPLICATE로 연결하고 후보는 REGISTERED", async () => {
    const d = await demoCandidates(t);
    const approvalId = await approved(t, createBody([{ candidateId: d.event, allowConflict: false }]));
    const existing = insertEvent(t, { title: "직무교육", start: at("05", "14:00"), end: at("05", "17:00") });
    t.db.conn
      .prepare(
        `UPDATE calendar_source_items SET linked_event_id = (SELECT id FROM calendar_events WHERE public_id = ?)
          WHERE id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?)`,
      )
      .run(existing.slice(4), d.event.slice(4));
    const res = await execute(approvalId);
    expect(res.status).toBe(207);
    expect(res.body.results).toEqual([
      expect.objectContaining({ status: "SKIPPED_DUPLICATE", eventId: existing, conflictAcknowledged: false }),
    ]);
    expect(res.body.createdCount).toBe(0);
    expect(await candidate(d.event)).toEqual(
      expect.objectContaining({ status: "REGISTERED", registeredEventId: existing }),
    );
  });

  it("거절한 승인과 다른 동작의 승인은 403", async () => {
    const d = await demoCandidates(t);
    const created = await http()
      .post("/api/approvals")
      .set(AUTH)
      .send(createBody([{ candidateId: d.event, allowConflict: false }]));
    await http()
      .post(`/api/approvals/${created.body.approvalId}/decision`)
      .set(AUTH)
      .send({ decision: "REJECT", scopeHash: created.body.scopeHash });
    const rejected = await execute(created.body.approvalId);
    expect(rejected.status).toBe(403);
    expect(rejected.body.error.code).toBe("APPROVAL_REQUIRED");

    const eventId = personal();
    const deleteApproval = await approved(t, {
      actionType: "CALENDAR_DELETE",
      purpose: "약속 취소",
      target: { eventId, eventRevision: 1 },
    });
    const mismatch = await execute(deleteApproval);
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.error.code).toBe("SCOPE_MISMATCH");
  });
});
