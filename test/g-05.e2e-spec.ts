import { randomUUID } from "node:crypto";
import request from "supertest";
import { candidateAad, lastCheckAad, type CandidateEnvelope } from "../src/calendar/envelopes.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { DEMO_MAIL, demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/event-candidates";

describe("G-05 일정 후보 수정·제외", () => {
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
  const patch = (id: string, body: object) => http().patch(`${URL}/${id}`).set(AUTH).send(body);
  const get = async (id: string) => (await http().get(`${URL}/${id}`).set(AUTH)).body;
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const row = (id: string) =>
    t.db.conn
      .prepare(
        "SELECT revision, status, reviewed_at, last_check_ciphertext, payload_ciphertext FROM event_candidates WHERE public_id = ?",
      )
      .get(id.slice(4)) as {
      revision: number;
      status: string;
      reviewed_at: number | null;
      last_check_ciphertext: Buffer | null;
      payload_ciphertext: Buffer;
    };
  const envelope = (id: string) => {
    const r = row(id);
    return t.app
      .get(FieldCrypto)
      .openJson<CandidateEnvelope>(r.payload_ciphertext, candidateAad(id.slice(4), r.revision));
  };

  async function demo(): Promise<{ deadline: string; event: string }> {
    const { analysisId } = await startAnalysis(t, `${DEMO_MAIL}\n\n${randomUUID()}`);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    const rows = t.db.conn
      .prepare(
        `SELECT c.public_id, c.kind FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
          WHERE a.public_id = ? ORDER BY c.id`,
      )
      .all(analysisId.slice(4)) as { public_id: string; kind: string }[];
    const byKind = (k: string) => `CND_${rows.find((r) => r.kind === k)!.public_id}`;
    return { deadline: byKind("DEADLINE"), event: byKind("EVENT") };
  }

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().patch(`${URL}/CND_x`).send({ revision: 1, title: "a" })).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      const d = await demo();
      t.keys.close();
      expect((await patch(d.event, { revision: 1, title: "직무교육 (예시교육원)" })).status).toBe(423);
    });

    it("없는 후보는 404, 등록된 후보는 409 CANDIDATE_ALREADY_REGISTERED", async () => {
      expect((await patch(`CND_${randomUUID()}`, { revision: 1, title: "a" })).status).toBe(404);
      const d = await demo();
      const { lastInsertRowid } = t.db.conn
        .prepare(
          `INSERT INTO calendar_events(public_id, payload_ciphertext, start_utc, end_utc, time_zone, kind)
           VALUES (?, X'01', 1796500000, 1796503600, 'Asia/Seoul', 'EVENT')`,
        )
        .run(randomUUID());
      t.db.conn
        .prepare(
          "UPDATE event_candidates SET status = 'applied', reviewed_at = 1, result_event_id = ? WHERE public_id = ?",
        )
        .run(lastInsertRowid, d.event.slice(4));
      const res = await patch(d.event, { revision: 1, title: "a" });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("CANDIDATE_ALREADY_REGISTERED");
    });

    it.each([
      ["revision 없음", { title: "a" }],
      ["바꿀 필드 없음", { revision: 1 }],
      ["정의되지 않은 필드", { revision: 1, title: "a", color: "red" }],
      ["status 없이 excludeReason만", { revision: 1, excludeReason: "참석 안 함" }],
      ["되돌리기와 excludeReason", { revision: 1, status: "PENDING_REVIEW", excludeReason: "x" }],
      ["허용하지 않은 status", { revision: 1, status: "REGISTERED" }],
      ["잘못된 시간대", { revision: 1, timeZone: "Mars/Base" }],
      ["빈 제목", { revision: 1, title: "" }],
    ])("%s는 400", async (_name, body) => {
      const d = await demo();
      const res = await patch(d.event, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const d = await demo();
      expect((await http().patch(`${URL}/${d.event}?x=1`).set(AUTH).send({ revision: 1, title: "a" })).status).toBe(
        400,
      );
    });
  });

  it("명세 예시와 같은 구조로 답하고, 이력을 남기고 검사 결과를 지운다", async () => {
    const d = await demo();
    const check = t.app
      .get(FieldCrypto)
      .sealJson(
        {
          verdict: "OK",
          checkedAt: t.clock.now(),
          calendarRevision: 1,
          candidateRevision: 1,
          duplicates: [],
          conflicts: [],
        },
        lastCheckAad(d.event.slice(4), 1),
      );
    t.db.conn
      .prepare("UPDATE event_candidates SET last_check_ciphertext = ? WHERE public_id = ?")
      .run(check, d.event.slice(4));
    t.clock.value += 300;
    const res = await patch(d.event, { revision: 1, title: "직무교육 (예시교육원)", location: "예시교육원 3층" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      candidateId: d.event,
      revision: 2,
      status: "PENDING_REVIEW",
      needsConfirmation: false,
      confirmationReasons: [],
      invalidatedApprovals: [],
      updatedAt: iso(t.clock.now()),
    });
    expect(row(d.event).last_check_ciphertext).toBeNull();
    const detail = await get(d.event);
    expect(detail).toEqual(
      expect.objectContaining({
        title: "직무교육 (예시교육원)",
        location: "예시교육원 3층",
        revision: 2,
        lastCheck: null,
      }),
    );
    expect(detail.history).toEqual([
      { revision: 1, changedBy: "SYSTEM", changedAt: iso(t.clock.now() - 300) },
      { revision: 2, changedBy: "USER", changedAt: iso(t.clock.now()) },
    ]);
  });

  it("시간을 직접 정하면 needsConfirmation이 false가 된다", async () => {
    const d = await demo();
    t.db.conn
      .prepare(
        `UPDATE event_candidates SET start_utc = NULL, end_utc = NULL, time_zone = NULL,
                confirmation_reasons = '["TIME_MISSING","TIMEZONE_UNCLEAR","EVIDENCE_WEAK"]' WHERE public_id = ?`,
      )
      .run(d.event.slice(4));
    const res = await patch(d.event, {
      revision: 1,
      start: "2026-12-05T14:00:00+09:00",
      end: "2026-12-05T17:00:00+09:00",
      timeZone: "Asia/Seoul",
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ needsConfirmation: false, confirmationReasons: [] }));
    expect(await get(d.event)).toEqual(
      expect.objectContaining({
        start: "2026-12-05T14:00:00+09:00",
        end: "2026-12-05T17:00:00+09:00",
        timeZone: "Asia/Seoul",
      }),
    );
  });

  it("시간을 정하지 않고 다른 값만 고치면 시간 사유는 남고 EVIDENCE_WEAK만 지워진다", async () => {
    const d = await demo();
    t.db.conn
      .prepare(
        `UPDATE event_candidates SET start_utc = NULL, end_utc = NULL, time_zone = NULL,
                confirmation_reasons = '["TIME_MISSING","EVIDENCE_WEAK"]' WHERE public_id = ?`,
      )
      .run(d.event.slice(4));
    const res = await patch(d.event, { revision: 1, location: "예시교육원" });
    expect(res.body.confirmationReasons).toEqual(["TIME_MISSING"]);
    expect(res.body.needsConfirmation).toBe(true);
  });

  it.each([
    ["end가 start보다 이름", { start: "2026-12-05T17:00:00+09:00", end: "2026-12-05T14:00:00+09:00" }],
    ["end와 start가 같음", { start: "2026-12-05T14:00:00+09:00", end: "2026-12-05T14:00:00+09:00" }],
    ["시간대와 맞지 않는 오프셋", { start: "2026-12-05T14:00:00+08:00", end: "2026-12-05T17:00:00+08:00" }],
    ["오프셋 없는 시각", { start: "2026-12-05T14:00:00", end: "2026-12-05T17:00:00" }],
    ["없는 날짜", { start: "2026-02-30T14:00:00+09:00" }],
    [
      "서머타임으로 없는 시각",
      { timeZone: "America/New_York", start: "2026-03-08T02:30:00-05:00", end: "2026-03-08T04:00:00-04:00" },
    ],
    ["종일인데 시각 형식", { allDay: true, start: "2026-12-05T00:00:00+09:00", end: "2026-12-06T00:00:00+09:00" }],
    ["종일 end가 start와 같음", { allDay: true, start: "2026-12-05", end: "2026-12-05" }],
    ["EVENT인데 end를 지움", { end: null }],
  ])("%s는 400", async (_name, body) => {
    const d = await demo();
    const res = await patch(d.event, { revision: 1, ...body });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("종일 일정은 날짜로 받고 end는 마지막 날의 다음 날이다", async () => {
    const d = await demo();
    const res = await patch(d.event, { revision: 1, allDay: true, start: "2026-12-05", end: "2026-12-06" });
    expect(res.status).toBe(200);
    expect(await get(d.event)).toEqual(
      expect.objectContaining({ allDay: true, start: "2026-12-05", end: "2026-12-06", timeZone: "Asia/Seoul" }),
    );
  });

  it("DEADLINE으로 바꾸면 end는 null이다", async () => {
    const d = await demo();
    const res = await patch(d.event, { revision: 1, kind: "DEADLINE" });
    expect(res.status).toBe(200);
    expect(await get(d.event)).toEqual(
      expect.objectContaining({ kind: "DEADLINE", start: "2026-12-05T14:00:00+09:00", end: null }),
    );
  });

  it("제외했다가 되돌리면 다시 PENDING_REVIEW, 옛 버전은 409", async () => {
    const d = await demo();
    const excluded = await patch(d.event, { revision: 1, status: "EXCLUDED", excludeReason: "개인 일정과 겹쳐 불참" });
    expect(excluded.body).toEqual(expect.objectContaining({ status: "EXCLUDED", revision: 2 }));
    expect(row(d.event).status).toBe("dismissed");
    expect(row(d.event).reviewed_at).toBe(t.clock.now());

    const stale = await patch(d.event, { revision: 1, status: "PENDING_REVIEW" });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("STALE_REVISION");

    const back = await patch(d.event, { revision: 2, status: "PENDING_REVIEW" });
    expect(back.body).toEqual(expect.objectContaining({ status: "PENDING_REVIEW", revision: 3 }));
    expect(row(d.event)).toEqual(expect.objectContaining({ status: "pending", reviewed_at: null }));
  });

  it("최신 버전이 아닌 후보는 되돌릴 수 없다 (409)", async () => {
    const d = await demo();
    await patch(d.event, { revision: 1, status: "EXCLUDED" });
    t.db.conn
      .prepare(
        `UPDATE calendar_source_items SET latest_version_key = 'newer'
          WHERE id = (SELECT source_item_id FROM event_candidates WHERE public_id = ?)`,
      )
      .run(d.event.slice(4));
    const res = await patch(d.event, { revision: 2, status: "PENDING_REVIEW" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_REVISION");
  });

  it("제외 사유가 암호문으로 저장되고 되돌리면 지워진다", async () => {
    const d = await demo();
    await patch(d.event, { revision: 1, status: "EXCLUDED", excludeReason: "개인 일정과 겹쳐 불참" });
    expect(envelope(d.event).excludeReason).toBe("개인 일정과 겹쳐 불참");
    expect(row(d.event).payload_ciphertext.toString("utf8")).not.toContain("불참");
    expect(JSON.stringify(await get(d.event))).not.toContain("불참");

    await patch(d.event, { revision: 2, status: "PENDING_REVIEW" });
    expect(envelope(d.event).excludeReason).toBeNull();

    await patch(d.event, { revision: 3, status: "EXCLUDED", excludeReason: "" });
    expect(envelope(d.event).excludeReason).toBeNull();
  });

  it("수정하면 이 후보를 고정한 승인이 INVALIDATED", async () => {
    const d = await demo();
    const approval = randomUUID();
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'CALENDAR_CREATE', 'APPROVED', X'01', 'h', ?, ?)`,
      )
      .run(approval, t.clock.now(), t.clock.now() + 1800);
    t.db.conn
      .prepare(
        "INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision) VALUES (?, 'CANDIDATE', ?, 1)",
      )
      .run(lastInsertRowid, d.event);
    const res = await patch(d.event, { revision: 1, title: "직무교육 (예시교육원)" });
    expect(res.body.invalidatedApprovals).toEqual([`APR_${approval}`]);
    const status = t.db.conn.prepare("SELECT status FROM approvals WHERE public_id = ?").get(approval) as {
      status: string;
    };
    expect(status.status).toBe("INVALIDATED");
  });

  it("같은 revision으로 동시에 두 번 고치면 하나만 성공", async () => {
    const d = await demo();
    const results = await Promise.all([
      patch(d.event, { revision: 1, title: "직무교육 A" }),
      patch(d.event, { revision: 1, title: "직무교육 B" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(row(d.event).revision).toBe(2);
  });
});
