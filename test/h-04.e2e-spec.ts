import { randomUUID } from "node:crypto";
import request from "supertest";
import { demoAiResult, DEMO_MAIL, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { alignClockToRealTime, approved } from "./support/approvals.js";
import { insertEvent, utc } from "./support/calendar.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const at = (day: string, hm: string) => utc(`2026-12-${day}T${hm}:00+09:00`);

describe("H-04 일정 삭제", () => {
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
  const remove = (eventId: string, approvalId: string, operationId: string = randomUUID()) =>
    http().delete(`/api/calendar/events/${eventId}`).set(AUTH).send({ approvalId, operationId });
  const personal = () =>
    insertEvent(t, { title: "개인 약속", start: at("05", "15:00"), end: at("05", "16:00"), location: "예시카페" });
  const deleteApproval = (eventId: string, extra: object = {}) =>
    approved(t, {
      actionType: "CALENDAR_DELETE",
      purpose: "약속 취소",
      target: { eventId, eventRevision: 1, ...extra },
    });
  const calendarRevision = () =>
    (t.db.conn.prepare("SELECT value FROM app_counters WHERE name = 'calendar'").get() as { value: number }).value;
  const listed = async () =>
    (
      await http()
        .get("/api/calendar/events")
        .query({ start: "2026-12-01T00:00:00+09:00", end: "2026-12-31T00:00:00+09:00" })
        .set(AUTH)
    ).body.items as { eventId: string }[];
  const history = (eventId: string) =>
    t.db.conn
      .prepare(
        `SELECT r.revision, r.caused_by_candidate_id AS candidate FROM calendar_event_revisions r
           JOIN calendar_events e ON e.id = r.event_id WHERE e.public_id = ?`,
      )
      .all(eventId.slice(4)) as { revision: number; candidate: number | null }[];
  /** 분석으로 후보를 만들고 EVENT 후보를 H-01로 등록한다. 같은 text로 다시 분석할 수 있게 text를 돌려준다. */
  const registeredFromMail = async () => {
    const text = `${DEMO_MAIL}\n\n${randomUUID()}`;
    const { analysisId } = await startAnalysis(t, text);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    const candidateId = `CND_${
      (
        t.db.conn
          .prepare(
            `SELECT c.public_id FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
              WHERE a.public_id = ? AND c.kind = 'EVENT'`,
          )
          .get(analysisId.slice(4)) as { public_id: string }
      ).public_id
    }`;
    const approvalId = await approved(t, {
      actionType: "CALENDAR_CREATE",
      purpose: "직무교육 일정 등록",
      target: { candidates: [{ candidateId, revision: 1, allowConflict: true }] },
    });
    const created = await http().post("/api/calendar/events").set(AUTH).send({ approvalId, operationId: randomUUID() });
    expect(created.status).toBe(201);
    return { text, candidateId, eventId: created.body.results[0].eventId as string };
  };

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      const res = await http()
        .delete(`/api/calendar/events/EVT_${randomUUID()}`)
        .send({ approvalId: "APR_x", operationId: randomUUID() });
      expect(res.status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await remove(`EVT_${randomUUID()}`, `APR_${randomUUID()}`)).status).toBe(423);
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      const res = await http()
        .delete(`/api/calendar/events/${personal()}`)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: randomUUID(), force: true });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const res = await http()
        .delete(`/api/calendar/events/${personal()}?hard=1`)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: randomUUID() });
      expect(res.status).toBe(400);
    });

    it("operationId가 UUID가 아니면 400", async () => {
      const res = await http()
        .delete(`/api/calendar/events/${personal()}`)
        .set(AUTH)
        .send({ approvalId: `APR_${randomUUID()}`, operationId: "op-1" });
      expect(res.status).toBe(400);
    });
  });

  it("명세 예시와 같은 구조로 답하고, 목록에서 빠지며 이력은 남는다", async () => {
    const eventId = personal();
    const approvalId = await deleteApproval(eventId);
    const before = calendarRevision();
    const res = await remove(eventId, approvalId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      eventId,
      deleted: true,
      fromCandidateId: null,
      calendarRevision: before + 1,
      alreadyProcessed: false,
    });
    expect(await listed()).toEqual([]);
    expect(history(eventId)).toEqual([{ revision: 1, candidate: null }]);
    const row = t.db.conn
      .prepare("SELECT revision, deleted_at FROM calendar_events WHERE public_id = ?")
      .get(eventId.slice(4)) as { revision: number; deleted_at: number | null };
    expect(row.revision).toBe(2);
    expect(row.deleted_at).toBe(t.clock.now());
  });

  it("삭제한 일정은 충돌 검사에 나오지 않는다", async () => {
    await registeredFromMail();
    const text = `${DEMO_MAIL}\n\n${randomUUID()}`;
    const { analysisId } = await startAnalysis(t, text);
    await waitForAnalysis(t, analysisId);
    const other = `CND_${
      (
        t.db.conn
          .prepare(
            `SELECT c.public_id FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
              WHERE a.public_id = ? AND c.kind = 'EVENT'`,
          )
          .get(analysisId.slice(4)) as { public_id: string }
      ).public_id
    }`;
    const eventId = personal();
    const check = async () =>
      (
        await http()
          .post("/api/event-candidates/checks")
          .set(AUTH)
          .send({ candidateIds: [other] })
      ).body.results[0].conflicts as { eventId: string | null }[];
    expect((await check()).map((c) => c.eventId)).toContain(eventId);
    await remove(eventId, await deleteApproval(eventId));
    expect((await check()).map((c) => c.eventId)).not.toContain(eventId);
  });

  it("A 일정 승인으로 B 일정을 지우려 하면 403 SCOPE_MISMATCH", async () => {
    const a = personal();
    const b = insertEvent(t, { title: "다른 약속", start: at("06", "10:00"), end: at("06", "11:00") });
    const res = await remove(b, await deleteApproval(a));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("SCOPE_MISMATCH");
    expect(await listed()).toHaveLength(2);
  });

  it("CALENDAR_UPDATE 승인으로는 지울 수 없다 (403 SCOPE_MISMATCH)", async () => {
    const eventId = personal();
    const approvalId = await approved(t, {
      actionType: "CALENDAR_UPDATE",
      purpose: "이름 변경",
      target: { eventId, eventRevision: 1, changes: { title: "바뀐 약속" } },
    });
    const res = await remove(eventId, approvalId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("SCOPE_MISMATCH");
  });

  it("승인 뒤 일정이 바뀌면 409 STALE_REVISION이고 지우지 않는다", async () => {
    const eventId = personal();
    const approvalId = await deleteApproval(eventId);
    t.db.conn.prepare("UPDATE approvals SET status = 'APPROVED' WHERE public_id = ?").run(approvalId.slice(4));
    const update = await approved(t, {
      actionType: "CALENDAR_UPDATE",
      purpose: "이름 변경",
      target: { eventId, eventRevision: 1, changes: { title: "바뀐 약속" } },
    });
    expect(
      (
        await http()
          .patch(`/api/calendar/events/${eventId}`)
          .set(AUTH)
          .send({ approvalId: update, operationId: randomUUID() })
      ).status,
    ).toBe(200);
    t.db.conn
      .prepare("UPDATE approvals SET status = 'APPROVED', invalidated_reason = NULL WHERE public_id = ?")
      .run(approvalId.slice(4));
    const res = await remove(eventId, approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_REVISION");
    expect(await listed()).toHaveLength(1);
  });

  it("두 번 삭제하면 404, 같은 operationId 재요청은 200 alreadyProcessed", async () => {
    const eventId = personal();
    const first = await deleteApproval(eventId);
    const second = await deleteApproval(eventId);
    const operationId = randomUUID();
    const res = await remove(eventId, first, operationId);
    expect(res.status).toBe(200);

    const again = await remove(eventId, first, operationId);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ ...res.body, alreadyProcessed: true });

    const reapprove = await http()
      .post("/api/approvals")
      .set(AUTH)
      .send({ actionType: "CALENDAR_DELETE", purpose: "다시 삭제", target: { eventId, eventRevision: 2 } });
    expect(reapprove.status).toBe(404);

    // 삭제와 동시에 승인된 다른 승인(경합)으로 다시 지우려 해도 404
    t.db.conn
      .prepare("UPDATE approvals SET status = 'APPROVED', invalidated_reason = NULL WHERE public_id = ?")
      .run(second.slice(4));
    const twice = await remove(eventId, second);
    expect(twice.status).toBe(404);
    expect(history(eventId)).toHaveLength(1);
  });

  it("삭제하면 이 일정을 고정한 다른 승인이 INVALIDATED", async () => {
    const eventId = personal();
    const first = await deleteApproval(eventId);
    const other = await approved(t, {
      actionType: "CALENDAR_UPDATE",
      purpose: "이름 변경",
      target: { eventId, eventRevision: 1, changes: { title: "바뀐 약속" } },
    });
    await remove(eventId, first);
    expect((await http().get(`/api/approvals/${other}`).set(AUTH)).body.status).toBe("INVALIDATED");
    expect((await http().get(`/api/approvals/${first}`).set(AUTH)).body).toEqual(
      expect.objectContaining({ status: "COMPLETED", invalidatedReason: null }),
    );
  });

  it("삭제한 일정의 출처를 다시 수집하면 새 후보가 1개 생긴다 (version_key #r1)", async () => {
    const { text, candidateId, eventId } = await registeredFromMail();
    const linked = () =>
      (
        t.db.conn
          .prepare(
            `SELECT s.linked_event_id FROM calendar_source_items s JOIN event_candidates c ON c.source_item_id = s.id
              WHERE c.public_id = ?`,
          )
          .get(candidateId.slice(4)) as { linked_event_id: number | null }
      ).linked_event_id;
    expect(linked()).not.toBeNull();

    await remove(eventId, await deleteApproval(eventId));
    expect(linked()).toBeNull();

    const { analysisId } = await startAnalysis(t, text);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    const rows = t.db.conn
      .prepare(
        `SELECT c.public_id, c.version_key, c.status FROM event_candidates c
          WHERE c.source_item_id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?) ORDER BY c.id`,
      )
      .all(candidateId.slice(4)) as { public_id: string; version_key: string; status: string }[];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.status).toBe("applied");
    expect(rows[1]!.status).toBe("pending");
    expect(rows[1]!.version_key).toBe(`${rows[0]!.version_key}#r1`);

    // 한 번 더 분석해도 더 늘지 않는다
    const { analysisId: again } = await startAnalysis(t, text);
    await waitForAnalysis(t, again);
    const count = t.db.conn
      .prepare(
        "SELECT COUNT(*) AS n FROM event_candidates WHERE source_item_id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?)",
      )
      .get(candidateId.slice(4)) as { n: number };
    expect(count.n).toBe(2);
  });

  it("등록된 일정이 그대로면 다시 분석해도 새 후보가 생기지 않는다", async () => {
    const { text, candidateId } = await registeredFromMail();
    const { analysisId } = await startAnalysis(t, text);
    await waitForAnalysis(t, analysisId);
    const count = t.db.conn
      .prepare(
        "SELECT COUNT(*) AS n FROM event_candidates WHERE source_item_id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?)",
      )
      .get(candidateId.slice(4)) as { n: number };
    expect(count.n).toBe(1);
  });

  it("취소 안내 후보를 반영하면 후보는 REGISTERED이고 삭제한 일정을 가리킨다", async () => {
    const { eventId } = await registeredFromMail();
    const text = `${DEMO_MAIL}\n\n${randomUUID()}`;
    const { analysisId } = await startAnalysis(t, text);
    await waitForAnalysis(t, analysisId);
    const cancel = (
      t.db.conn
        .prepare(
          `SELECT c.public_id FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
            WHERE a.public_id = ? AND c.kind = 'EVENT'`,
        )
        .get(analysisId.slice(4)) as { public_id: string }
    ).public_id;
    t.db.conn
      .prepare(
        `UPDATE event_candidates SET change_type = 'CANCEL', base_event_revision = 1,
                target_event_id = (SELECT id FROM calendar_events WHERE public_id = ?) WHERE public_id = ?`,
      )
      .run(eventId.slice(4), cancel);
    const approvalId = await deleteApproval(eventId, { fromCandidateId: `CND_${cancel}`, candidateRevision: 1 });
    const res = await remove(eventId, approvalId);
    expect(res.status).toBe(200);
    expect(res.body.fromCandidateId).toBe(`CND_${cancel}`);
    const detail = (await http().get(`/api/event-candidates/CND_${cancel}`).set(AUTH)).body;
    expect(detail).toEqual(expect.objectContaining({ status: "REGISTERED", registeredEventId: eventId }));
    expect(history(eventId)[0]!.candidate).not.toBeNull();
    expect(await listed()).toEqual([]);
  });

  it("더 새로운 취소 안내가 수집되면 옛 후보로는 지우지 않는다 (409)", async () => {
    const eventId = personal();
    const { analysisId } = await startAnalysis(t, `${DEMO_MAIL}\n\n${randomUUID()}`);
    await waitForAnalysis(t, analysisId);
    const cancel = (
      t.db.conn
        .prepare(
          `SELECT c.public_id FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
            WHERE a.public_id = ? AND c.kind = 'EVENT'`,
        )
        .get(analysisId.slice(4)) as { public_id: string }
    ).public_id;
    t.db.conn
      .prepare(
        `UPDATE event_candidates SET change_type = 'CANCEL', base_event_revision = 1,
                target_event_id = (SELECT id FROM calendar_events WHERE public_id = ?) WHERE public_id = ?`,
      )
      .run(eventId.slice(4), cancel);
    const approvalId = await deleteApproval(eventId, { fromCandidateId: `CND_${cancel}`, candidateRevision: 1 });
    t.db.conn
      .prepare(
        `UPDATE calendar_source_items SET latest_version_key = 'newer'
          WHERE id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?)`,
      )
      .run(cancel);
    const res = await remove(eventId, approvalId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_REVISION");
    expect(await listed()).toHaveLength(1);
  });
});
