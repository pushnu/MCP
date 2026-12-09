import { randomUUID } from "node:crypto";
import request from "supertest";
import { eventAad, lastCheckAad, type EventEnvelope, type LastCheckEnvelope } from "../src/calendar/envelopes.js";
import { zonedToUtc } from "../src/calendar/time.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { DEMO_MAIL, demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/event-candidates";
const seoul = (date: string, time: string) => zonedToUtc(date, time, "Asia/Seoul");

describe("G-04 일정 후보 상세 조회", () => {
  let t: TestApp;
  let ai: FakeAnalysisProvider;

  beforeEach(async () => {
    ai = new FakeAnalysisProvider();
    const result = demoAiResult();
    (result.events[1] as { location: string | null }).location = "예시교육원 3층";
    ai.analyze.mockResolvedValue(result);
    t = await createTestApp({ imports: [fakeAiModule(ai)] });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const get = (id: string) => http().get(`${URL}/${id}`).set(AUTH);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const crypto = () => t.app.get(FieldCrypto);

  async function demo(): Promise<{ analysisId: string; sourceId: string; deadline: string; event: string }> {
    const { analysisId, sourceId } = await startAnalysis(t, `${DEMO_MAIL}\n\n${randomUUID()}`);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    const rows = t.db.conn
      .prepare(
        `SELECT c.public_id, c.kind FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
          WHERE a.public_id = ? ORDER BY c.id`,
      )
      .all(analysisId.slice(4)) as { public_id: string; kind: string }[];
    const byKind = (k: string) => `CND_${rows.find((r) => r.kind === k)!.public_id}`;
    return { analysisId, sourceId, deadline: byKind("DEADLINE"), event: byKind("EVENT") };
  }

  /** 로컬 일정을 하나 넣는다 (H-01이 아직 없어 직접 넣는다). */
  function insertEvent(envelope: EventEnvelope, start: number, end: number): { id: string; rowId: number } {
    const uuid = randomUUID();
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO calendar_events(public_id, payload_ciphertext, start_utc, end_utc, time_zone, kind)
         VALUES (?, ?, ?, ?, 'Asia/Seoul', 'EVENT')`,
      )
      .run(uuid, crypto().sealJson(envelope, eventAad(uuid, 1)), start, end);
    return { id: `EVT_${uuid}`, rowId: Number(lastInsertRowid) };
  }
  function setLastCheck(candidateId: string, check: Omit<LastCheckEnvelope, "candidateRevision" | "calendarRevision">) {
    const uuid = candidateId.slice(4);
    t.db.conn
      .prepare("UPDATE event_candidates SET last_check_ciphertext = ? WHERE public_id = ?")
      .run(crypto().sealJson({ ...check, calendarRevision: 0, candidateRevision: 1 }, lastCheckAad(uuid, 1)), uuid);
  }

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(`${URL}/CND_x`)).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      const d = await demo();
      t.keys.close();
      expect((await get(d.event)).status).toBe(423);
    });

    it("없는 후보는 404", async () => {
      const res = await get(`CND_${randomUUID()}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
      expect((await get("CND002")).status).toBe(404);
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const d = await demo();
      expect((await http().get(`${URL}/${d.event}?x=1`).set(AUTH)).status).toBe(400);
    });
  });

  it("명세 예시와 같은 구조: 근거, 이력, 현재 일정에서 읽은 충돌 제목", async () => {
    const d = await demo();
    const personal = insertEvent(
      { title: "개인 약속", location: null, description: null },
      seoul("2026-12-05", "15:00"),
      seoul("2026-12-05", "16:00"),
    );
    const checkedAt = t.clock.now() + 240;
    setLastCheck(d.event, {
      verdict: "CONFLICT",
      checkedAt,
      duplicates: [],
      conflicts: [{ eventId: personal.id, candidateId: null, overlapMinutes: 60 }],
    });

    const res = await get(d.event);
    expect(res.status).toBe(200);
    const createdAt = iso(t.clock.now());
    expect(res.body).toEqual({
      candidateId: d.event,
      revision: 1,
      kind: "EVENT",
      changeType: "CREATE",
      title: "직무교육",
      start: "2026-12-05T14:00:00+09:00",
      end: "2026-12-05T17:00:00+09:00",
      allDay: false,
      timeZone: "Asia/Seoul",
      location: "예시교육원 3층",
      status: "PENDING_REVIEW",
      needsConfirmation: false,
      confirmationReasons: [],
      origin: { type: "ANALYSIS", sourceId: d.sourceId, analysisId: d.analysisId, importId: null },
      relatedEventId: null,
      registeredEventId: null,
      description: null,
      evidence: [{ blockId: "B04", quote: "교육 일시: 2026년 12월 5일(토) 오후 2시~5시" }],
      externalUid: null,
      diff: null,
      lastCheck: {
        verdict: "CONFLICT",
        checkedAt: iso(checkedAt),
        duplicates: [],
        conflicts: [
          {
            eventId: personal.id,
            candidateId: null,
            title: "개인 약속",
            start: "2026-12-05T15:00:00+09:00",
            end: "2026-12-05T16:00:00+09:00",
            overlapMinutes: 60,
          },
        ],
      },
      history: [{ revision: 1, changedBy: "SYSTEM", changedAt: createdAt }],
      createdAt,
    });
    expect(JSON.stringify(res.body)).not.toContain("excludeReason");
  });

  it("근거 문장이 출처 블록의 글과 같다", async () => {
    const d = await demo();
    const source = await http().get(`/api/sources/${d.sourceId}`).set(AUTH);
    const blocks = new Map((source.body.blocks as { blockId: string; text: string }[]).map((b) => [b.blockId, b.text]));
    for (const id of [d.event, d.deadline]) {
      const res = await get(id);
      expect(res.body.evidence.length).toBeGreaterThan(0);
      for (const e of res.body.evidence as { blockId: string; quote: string }[]) {
        expect(blocks.get(e.blockId)).toContain(e.quote);
      }
    }
  });

  it("충돌 목록에서 삭제된 일정과 더 이상 검토 전이 아닌 후보는 빠지고 제목은 지금 값이다", async () => {
    const d = await demo();
    const gone = insertEvent(
      { title: "지운 약속", location: null, description: null },
      seoul("2026-12-05", "15:00"),
      seoul("2026-12-05", "16:00"),
    );
    t.db.conn.prepare("UPDATE calendar_events SET deleted_at = 1 WHERE public_id = ?").run(gone.id.slice(4));
    const other = await demo();
    setLastCheck(d.event, {
      verdict: "CONFLICT",
      checkedAt: t.clock.now(),
      duplicates: [{ eventId: null, candidateId: other.event, reason: "SAME_SOURCE_AND_TIME" }],
      conflicts: [
        { eventId: gone.id, candidateId: null, overlapMinutes: 60 },
        { eventId: null, candidateId: other.event, overlapMinutes: 180 },
      ],
    });
    const before = await get(d.event);
    expect(before.body.lastCheck.conflicts).toEqual([
      {
        eventId: null,
        candidateId: other.event,
        title: "직무교육",
        start: "2026-12-05T14:00:00+09:00",
        end: "2026-12-05T17:00:00+09:00",
        overlapMinutes: 180,
      },
    ]);
    expect(before.body.lastCheck.duplicates).toEqual([
      { eventId: null, candidateId: other.event, reason: "SAME_SOURCE_AND_TIME" },
    ]);

    t.db.conn
      .prepare("UPDATE event_candidates SET status = 'dismissed', reviewed_at = 1 WHERE public_id = ?")
      .run(other.event.slice(4));
    const after = await get(d.event);
    expect(after.body.lastCheck.conflicts).toEqual([]);
  });

  it("UPDATE 후보의 diff가 바뀐 필드만 담고, 대상이 삭제됐으면 null이다", async () => {
    const d = await demo();
    const target = insertEvent(
      { title: "직무교육", location: null, description: null },
      seoul("2026-12-05", "14:00"),
      seoul("2026-12-05", "16:00"),
    );
    t.db.conn
      .prepare(
        "UPDATE event_candidates SET change_type = 'UPDATE', target_event_id = ?, base_event_revision = 1 WHERE public_id = ?",
      )
      .run(target.rowId, d.event.slice(4));

    const res = await get(d.event);
    expect(res.body.relatedEventId).toBe(target.id);
    expect(res.body.diff).toEqual([
      { field: "end", before: "2026-12-05T16:00:00+09:00", after: "2026-12-05T17:00:00+09:00" },
      { field: "location", before: null, after: "예시교육원 3층" },
    ]);

    t.db.conn.prepare("UPDATE calendar_events SET deleted_at = 1 WHERE id = ?").run(target.rowId);
    expect((await get(d.event)).body.diff).toBeNull();
  });

  it("CREATE·CANCEL 후보의 diff는 null이다", async () => {
    const d = await demo();
    expect((await get(d.deadline)).body.diff).toBeNull();
  });

  it("후보 암호문을 다른 revision 것으로 바꾸면 422", async () => {
    const d = await demo();
    t.db.conn.prepare("UPDATE event_candidates SET revision = 2 WHERE public_id = ?").run(d.event.slice(4));
    const res = await get(d.event);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INTEGRITY_FAILED");
  });
});
