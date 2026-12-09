import { randomUUID } from "node:crypto";
import request from "supertest";
import { lastCheckAad, type LastCheckEnvelope } from "../src/calendar/envelopes.js";
import { CandidateService } from "../src/calendar/candidate.service.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { DEMO_MAIL, demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/event-candidates";

describe("G-03 일정 후보 목록 조회", () => {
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
  const list = (query = "") => http().get(`${URL}${query}`).set(AUTH);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
  const ids = (res: request.Response) => (res.body.items as { candidateId: string }[]).map((i) => i.candidateId);

  /** 시연 메일 분석 → 마감(DEADLINE)과 교육(EVENT) 후보 두 개 */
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
  /** DB 상태를 바꾼다. 등록 상태(applied·linked_duplicate)는 DB 제약상 결과 일정이 있어야 한다. */
  function setStatus(candidateId: string, status: string): void {
    let resultEvent: number | bigint | null = null;
    if (status === "applied" || status === "linked_duplicate") {
      resultEvent = t.db.conn
        .prepare(
          `INSERT INTO calendar_events(public_id, payload_ciphertext, start_utc, end_utc, time_zone, kind)
           VALUES (?, X'01', 1796500000, 1796503600, 'Asia/Seoul', 'EVENT')`,
        )
        .run(randomUUID()).lastInsertRowid;
    }
    t.db.conn
      .prepare("UPDATE event_candidates SET status = ?, reviewed_at = ?, result_event_id = ? WHERE public_id = ?")
      .run(status, status === "pending" ? null : t.clock.now(), resultEvent, candidateId.slice(4));
  }

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(URL)).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await list()).status).toBe(423);
    });

    it.each([
      ["정의되지 않은 쿼리", "?page=1"],
      ["알 수 없는 상태", "?status=DONE"],
      ["상태 중복", "?status=EXCLUDED,EXCLUDED"],
      ["알 수 없는 종류", "?kind=MEETING"],
      ["needsConfirmation 형식 오류", "?needsConfirmation=yes"],
      ["시각 형식 오류", "?from=2026-12-01 00:00"],
      ["limit 101", "?limit=101"],
      ["깨진 cursor", "?cursor=abc"],
    ])("%s는 400", async (_name, query) => {
      const res = await list(query);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });
  });

  it("명세 예시와 같은 구조: DEADLINE의 end=null, 검사 요약(lastCheck)", async () => {
    const d = await demo();
    const checkedAt = t.clock.now() + 240;
    const envelope: LastCheckEnvelope = {
      verdict: "CONFLICT",
      checkedAt,
      calendarRevision: 0,
      candidateRevision: 1,
      duplicates: [],
      conflicts: [],
    };
    t.db.conn
      .prepare("UPDATE event_candidates SET last_check_ciphertext = ? WHERE public_id = ?")
      .run(t.app.get(FieldCrypto).sealJson(envelope, lastCheckAad(d.event.slice(4), 1)), d.event.slice(4));

    const res = await list(`?analysisId=${d.analysisId}&status=PENDING_REVIEW`);
    expect(res.status).toBe(200);
    const origin = { type: "ANALYSIS", sourceId: d.sourceId, analysisId: d.analysisId, importId: null };
    const createdAt = iso(t.clock.now());
    expect(res.body).toEqual({
      items: [
        {
          candidateId: d.event,
          revision: 1,
          kind: "EVENT",
          changeType: "CREATE",
          title: "직무교육",
          start: "2026-12-05T14:00:00+09:00",
          end: "2026-12-05T17:00:00+09:00",
          allDay: false,
          timeZone: "Asia/Seoul",
          location: null,
          status: "PENDING_REVIEW",
          needsConfirmation: false,
          confirmationReasons: [],
          origin,
          relatedEventId: null,
          registeredEventId: null,
          lastCheck: { verdict: "CONFLICT", checkedAt: iso(checkedAt) },
          createdAt,
        },
        {
          candidateId: d.deadline,
          revision: 1,
          kind: "DEADLINE",
          changeType: "CREATE",
          title: "직무교육 서류 제출 마감",
          start: "2026-12-04T18:00:00+09:00",
          end: null,
          allDay: false,
          timeZone: "Asia/Seoul",
          location: null,
          status: "PENDING_REVIEW",
          needsConfirmation: false,
          confirmationReasons: [],
          origin,
          relatedEventId: null,
          registeredEventId: null,
          lastCheck: null,
          createdAt,
        },
      ],
      nextCursor: null,
    });
  });

  it("상태 세 종류와 쉼표 조합이 DB 네 상태에 맞게 나온다", async () => {
    const a = await demo();
    const b = await demo();
    setStatus(a.deadline, "dismissed");
    setStatus(a.event, "applied");
    setStatus(b.deadline, "linked_duplicate");
    // b.event는 pending

    expect(ids(await list())).toEqual([b.event]);
    expect(ids(await list("?status=PENDING_REVIEW"))).toEqual([b.event]);
    expect(ids(await list("?status=EXCLUDED"))).toEqual([a.deadline]);
    expect(
      (await list("?status=REGISTERED")).body.items.map((i: { candidateId: string }) => i.candidateId).sort(),
    ).toEqual([a.event, b.deadline].sort());
    const all = await list("?status=PENDING_REVIEW,EXCLUDED,REGISTERED");
    expect(ids(all).sort()).toEqual([a.deadline, a.event, b.deadline, b.event].sort());
    const statuses = Object.fromEntries(
      (all.body.items as { candidateId: string; status: string }[]).map((i) => [i.candidateId, i.status]),
    );
    expect(statuses).toEqual({
      [a.deadline]: "EXCLUDED",
      [a.event]: "REGISTERED",
      [b.deadline]: "REGISTERED",
      [b.event]: "PENDING_REVIEW",
    });
  });

  it("시간 미정 후보는 from 없이 조회하면 나오고, from·to가 있으면 빠진다", async () => {
    const d = await demo();
    t.db.conn
      .prepare(
        `UPDATE event_candidates SET start_utc = NULL, end_utc = NULL, time_zone = NULL,
                confirmation_reasons = '["TIME_MISSING"]' WHERE public_id = ?`,
      )
      .run(d.event.slice(4));

    const all = await list();
    const missing = (all.body.items as { candidateId: string }[]).find((i) => i.candidateId === d.event);
    expect(missing).toEqual(
      expect.objectContaining({
        start: null,
        end: null,
        timeZone: null,
        allDay: false,
        needsConfirmation: true,
        confirmationReasons: ["TIME_MISSING"],
      }),
    );
    expect(ids(await list("?needsConfirmation=true"))).toEqual([d.event]);
    expect(ids(await list("?needsConfirmation=false"))).toEqual([d.deadline]);
    expect(ids(await list("?from=2026-12-01T00:00:00Z"))).toEqual([d.deadline]);
    expect(ids(await list("?to=2026-12-31T00:00:00Z"))).toEqual([d.deadline]);
  });

  it("from은 이 시각 이후 시작, to는 이 시각 이전 시작이다", async () => {
    const d = await demo();
    expect(ids(await list("?from=2026-12-05T00:00:00%2B09:00"))).toEqual([d.event]);
    expect(ids(await list("?to=2026-12-05T00:00:00%2B09:00"))).toEqual([d.deadline]);
    expect(ids(await list("?from=2026-12-04T18:00:00%2B09:00&to=2026-12-05T14:00:00%2B09:00"))).toEqual([
      d.event,
      d.deadline,
    ]);
  });

  it("종일 후보는 날짜 형식으로 준다", async () => {
    const d = await demo();
    t.db.conn
      .prepare(
        "UPDATE event_candidates SET all_day_start_on = '2026-12-05', all_day_end_on = '2026-12-06' WHERE public_id = ?",
      )
      .run(d.event.slice(4));
    t.db.conn
      .prepare(
        "UPDATE event_candidates SET all_day_start_on = '2026-12-04', all_day_end_on = '2026-12-05' WHERE public_id = ?",
      )
      .run(d.deadline.slice(4));
    const items = (await list()).body.items as { candidateId: string }[];
    expect(items.find((i) => i.candidateId === d.event)).toEqual(
      expect.objectContaining({ allDay: true, start: "2026-12-05", end: "2026-12-06", timeZone: "Asia/Seoul" }),
    );
    expect(items.find((i) => i.candidateId === d.deadline)).toEqual(
      expect.objectContaining({ allDay: true, start: "2026-12-04", end: null }),
    );
  });

  it("kind·sourceId·analysisId·importId로 거르고, 수집 후보의 origin은 ICS다", async () => {
    const a = await demo();
    const b = await demo();
    const importUuid = randomUUID();
    const sourceRow = (
      t.db.conn.prepare("SELECT id FROM sources WHERE public_id = ?").get(b.sourceId.slice(4)) as { id: number }
    ).id;
    const { lastInsertRowid } = t.db.conn
      .prepare(
        "INSERT INTO calendar_imports(public_id, source_id, origin, result_json) VALUES (?, ?, 'ICS_FILE', '{}')",
      )
      .run(importUuid, sourceRow);
    t.db.conn
      .prepare("UPDATE event_candidates SET analysis_id = NULL, import_id = ? WHERE public_id = ?")
      .run(lastInsertRowid, b.event.slice(4));

    expect(ids(await list("?kind=DEADLINE")).sort()).toEqual([a.deadline, b.deadline].sort());
    expect(ids(await list(`?analysisId=${a.analysisId}`))).toEqual([a.event, a.deadline]);
    expect(ids(await list(`?sourceId=${b.sourceId}`))).toEqual([b.event, b.deadline]);
    const imported = await list(`?importId=IMP_${importUuid}`);
    expect(ids(imported)).toEqual([b.event]);
    expect(imported.body.items[0].origin).toEqual({
      type: "ICS",
      sourceId: b.sourceId,
      analysisId: null,
      importId: `IMP_${importUuid}`,
    });
    expect(ids(await list(`?analysisId=ANL_${randomUUID()}`))).toEqual([]);
    expect(ids(await list("?sourceId=SRC001"))).toEqual([]);
  });

  it("UPDATE 후보의 relatedEventId와 등록된 후보의 registeredEventId를 준다", async () => {
    const d = await demo();
    const eventUuid = randomUUID();
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO calendar_events(public_id, payload_ciphertext, start_utc, end_utc, time_zone, kind)
         VALUES (?, X'01', 1796500000, 1796503600, 'Asia/Seoul', 'EVENT')`,
      )
      .run(eventUuid);
    t.db.conn
      .prepare(
        "UPDATE event_candidates SET change_type = 'UPDATE', target_event_id = ?, base_event_revision = 1 WHERE public_id = ?",
      )
      .run(lastInsertRowid, d.event.slice(4));
    t.db.conn
      .prepare(
        "UPDATE event_candidates SET status = 'applied', reviewed_at = 1, result_event_id = ? WHERE public_id = ?",
      )
      .run(lastInsertRowid, d.deadline.slice(4));
    const items = (await list("?status=PENDING_REVIEW,REGISTERED")).body.items as { candidateId: string }[];
    expect(items.find((i) => i.candidateId === d.event)).toEqual(
      expect.objectContaining({ changeType: "UPDATE", relatedEventId: `EVT_${eventUuid}`, registeredEventId: null }),
    );
    expect(items.find((i) => i.candidateId === d.deadline)).toEqual(
      expect.objectContaining({ status: "REGISTERED", registeredEventId: `EVT_${eventUuid}` }),
    );
  });

  it("최근 것부터 limit·cursor로 나눠 받는다", async () => {
    const a = await demo();
    t.clock.value += 60;
    const b = await demo();
    const first = await list("?limit=3");
    expect(ids(first)).toEqual([b.event, b.deadline, a.event]);
    const second = await list(`?limit=3&cursor=${first.body.nextCursor}`);
    expect(ids(second)).toEqual([a.deadline]);
    expect(second.body.nextCursor).toBeNull();
    expect((await list(`?limit=3&kind=EVENT&cursor=${first.body.nextCursor}`)).status).toBe(400);
  });

  it("MCP list_event_candidates가 같은 서비스 함수를 부른다", async () => {
    const d = await demo();
    const viaHttp = await list(`?analysisId=${d.analysisId}`);
    const viaService = t.app
      .get(CandidateService)
      .find({ status: ["PENDING_REVIEW"], analysisId: d.analysisId, limit: 20 });
    expect(viaService).toEqual(viaHttp.body);
  });
});
