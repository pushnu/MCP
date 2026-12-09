import { gzipSync } from "node:zlib";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { SourceService } from "../src/source/source.service.js";
import { insertEvent } from "./support/calendar.js";
import { FakeDns, FakeHttps, netOverrides } from "./support/fake-net.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL_ = "/api/calendar/imports/ics";
const RANGE = { rangeStart: "2027-01-01", rangeEnd: "2027-03-31" };
const FEED = "https://calendar.example.org/edu.ics";

interface VEvent {
  uid: string;
  start?: string;
  end?: string | null;
  summary?: string;
  location?: string;
  sequence?: number;
  dtstamp?: string;
  status?: string;
  rrule?: string;
  extra?: string[];
}

/** 시험용 ICS. 시각은 Asia/Seoul(VTIMEZONE 없이 IANA TZID) */
function ics(events: VEvent[], header: string[] = ["X-WR-CALNAME:예시교육원 일정"]): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Example Edu//KR", ...header];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${e.dtstamp ?? "20261201T000000Z"}`,
      `SEQUENCE:${e.sequence ?? 0}`,
      e.start?.length === 8
        ? `DTSTART;VALUE=DATE:${e.start}`
        : `DTSTART;TZID=Asia/Seoul:${e.start ?? "20270110T140000"}`,
    );
    if (e.end !== null) {
      lines.push(
        e.end?.length === 8 ? `DTEND;VALUE=DATE:${e.end}` : `DTEND;TZID=Asia/Seoul:${e.end ?? "20270110T160000"}`,
      );
    }
    lines.push(`SUMMARY:${e.summary ?? "직무교육"}`);
    if (e.location) lines.push(`LOCATION:${e.location}`);
    if (e.status) lines.push(`STATUS:${e.status}`);
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    lines.push(...(e.extra ?? []), "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

describe("G-01 ICS 일정 수집", () => {
  let t: TestApp;
  let dns: FakeDns;
  let https: FakeHttps;

  beforeEach(async () => {
    dns = new FakeDns();
    https = new FakeHttps();
    dns.hosts.set("calendar.example.org", ["93.184.216.34"]);
    t = await createTestApp({ overrides: netOverrides(dns, https) });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const upload = (text: string | Buffer, fields: Record<string, string> = RANGE, name = "edu.ics") => {
    const req = http().post(URL_).set(AUTH);
    for (const [k, v] of Object.entries(fields)) req.field(k, v);
    return req.attach("file", Buffer.from(text), name);
  };
  const json = (body: Record<string, unknown>) =>
    http()
      .post(URL_)
      .set(AUTH)
      .send({ ...RANGE, ...body });
  const candidates = () =>
    t.db.conn
      .prepare(
        `SELECT public_id, status, change_type, start_utc, end_utc, time_zone, all_day_start_on, all_day_end_on,
                target_event_id, base_event_revision FROM event_candidates ORDER BY id`,
      )
      .all() as {
      public_id: string;
      status: string;
      change_type: string;
      start_utc: number | null;
      end_utc: number | null;
      time_zone: string | null;
      all_day_start_on: string | null;
      all_day_end_on: string | null;
      target_event_id: number | null;
      base_event_revision: number | null;
    }[];
  const candidate = async (id: string) => (await http().get(`/api/event-candidates/${id}`).set(AUTH)).body;

  /** 후보를 등록한 것처럼 만든다(H-01이 남기는 상태). 일정의 행 번호를 돌려준다. */
  const markRegistered = (candidateId: string): number => {
    const c = t.db.conn
      .prepare("SELECT id, source_item_id, start_utc, end_utc FROM event_candidates WHERE public_id = ?")
      .get(candidateId.slice(4)) as { id: number; source_item_id: number; start_utc: number; end_utc: number };
    const eventId = insertEvent(t, {
      title: "직무교육",
      start: c.start_utc,
      end: c.end_utc,
      originCandidateRowId: c.id,
    });
    const row = (
      t.db.conn.prepare("SELECT id FROM calendar_events WHERE public_id = ?").get(eventId.slice(4)) as {
        id: number;
      }
    ).id;
    t.db.conn
      .prepare("UPDATE event_candidates SET status = 'applied', result_event_id = ?, reviewed_at = ? WHERE id = ?")
      .run(row, t.clock.now(), c.id);
    t.db.conn.prepare("UPDATE calendar_source_items SET linked_event_id = ? WHERE id = ?").run(row, c.source_item_id);
    return row;
  };
  /** 등록한 일정을 지운 것처럼 만든다(H-04가 남기는 상태). */
  const markDeleted = (eventRowId: number) => {
    t.db.conn
      .prepare("UPDATE calendar_events SET deleted_at = ?, revision = revision + 1 WHERE id = ?")
      .run(t.clock.now(), eventRowId);
    t.db.conn
      .prepare("UPDATE calendar_source_items SET linked_event_id = NULL WHERE linked_event_id = ?")
      .run(eventRowId);
  };

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().post(URL_).send({ url: FEED })).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await json({ url: FEED })).status).toBe(423);
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      expect((await json({ url: FEED, calendarId: "x" })).status).toBe(400);
    });

    it("정의되지 않은 쿼리는 400", async () => {
      const res = await http().post(URL_).query({ dryRun: "1" }).set(AUTH).send({ url: FEED });
      expect(res.status).toBe(400);
    });

    it("입력 방식이 0개면 400", async () => {
      const res = await json({});
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("입력 방식이 2개면 400", async () => {
      expect((await upload(ics([{ uid: "a" }]), { ...RANGE, url: FEED })).status).toBe(400);
      expect((await json({ url: FEED, sourceId: "SRC_x", attachmentId: "ATT_x" })).status).toBe(400);
    });

    it("기간이 366일을 넘거나 거꾸로면 400", async () => {
      expect((await json({ url: FEED, rangeStart: "2027-01-01", rangeEnd: "2028-01-03" })).status).toBe(400);
      expect((await json({ url: FEED, rangeStart: "2027-03-01", rangeEnd: "2027-01-01" })).status).toBe(400);
      expect(https.get).not.toHaveBeenCalled();
    });

    it("5MB를 넘는 파일은 413", async () => {
      const big = ics([{ uid: "a", extra: [`DESCRIPTION:${"가".repeat(2 * 1024 * 1024)}`] }]);
      expect((await upload(big)).status).toBe(413);
    });

    it("ICS가 아닌 파일은 415", async () => {
      const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
      expect((await upload(png, RANGE, "edu.png")).status).toBe(415);
    });

    it("해석할 수 없는 ICS는 422 ICS_PARSE_FAILED", async () => {
      const res = await upload("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Asia/Seoul:garbage\r\n");
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("ICS_PARSE_FAILED");
    });
  });

  it("파일을 수집하면 201, 명세 예시와 같은 구조", async () => {
    const res = await upload(
      ics([
        { uid: "edu-1@example.org", location: "본관 3층" },
        { uid: "edu-2@example.org", start: "20270120T090000", end: "20270120T120000", summary: "보충 교육" },
      ]),
    );
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      importId: expect.stringMatching(/^IMP_/),
      origin: "ICS_FILE",
      sourceId: expect.stringMatching(/^SRC_/),
      totalEvents: 2,
      createdCandidates: 2,
      updatedCandidates: 0,
      skippedDuplicates: 0,
      cancelledEvents: 0,
      candidateIds: [expect.stringMatching(/^CND_/), expect.stringMatching(/^CND_/)],
      errors: [],
      createdAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
    const first = await candidate(res.body.candidateIds[0]);
    expect(first).toMatchObject({
      title: "직무교육",
      location: "본관 3층",
      start: "2027-01-10T14:00:00+09:00",
      end: "2027-01-10T16:00:00+09:00",
      timeZone: "Asia/Seoul",
      status: "PENDING_REVIEW",
    });
    // 수집 내부용 출처는 출처 API로 보이지 않는다.
    expect((await http().get(`/api/sources/${res.body.sourceId}`).set(AUTH)).status).toBe(404);
  });

  it("같은 ICS를 두 번 수집하면 두 번째는 createdCandidates=0이고 출처는 같다", async () => {
    const text = ics([{ uid: "a" }, { uid: "b", start: "20270111T100000", end: "20270111T110000" }]);
    const first = await upload(text);
    const second = await upload(text, RANGE, "renamed.ics");
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ createdCandidates: 0, skippedDuplicates: 2, candidateIds: [] });
    expect(second.body.sourceId).toBe(first.body.sourceId);
    expect(second.body.importId).not.toBe(first.body.importId);
    expect(candidates()).toHaveLength(2);
    expect((t.db.conn.prepare("SELECT count(*) AS n FROM sources").get() as { n: number }).n).toBe(1);
  });

  it("사용자가 G-05로 시간을 고친 뒤 같은 ICS를 다시 수집해도 변경 후보가 생기지 않는다", async () => {
    const text = ics([{ uid: "a" }]);
    const first = await upload(text);
    const id = first.body.candidateIds[0] as string;
    const patched = await http()
      .patch(`/api/event-candidates/${id}`)
      .set(AUTH)
      .send({
        revision: 1,
        start: "2027-01-10T15:00:00+09:00",
        end: "2027-01-10T17:00:00+09:00",
        timeZone: "Asia/Seoul",
      });
    expect(patched.status).toBe(200);
    const again = await upload(text);
    expect(again.body).toMatchObject({ createdCandidates: 0, updatedCandidates: 0, skippedDuplicates: 1 });
    expect((await candidate(id)).status).toBe("PENDING_REVIEW");
  });

  it("SEQUENCE만 오른 ICS, 제목만 바뀐 ICS는 후보가 생기지 않고 기존 pending 후보가 그대로다", async () => {
    const first = await upload(ics([{ uid: "a" }]));
    const seq = await upload(ics([{ uid: "a", sequence: 1, dtstamp: "20261202T000000Z" }]));
    const title = await upload(
      ics([{ uid: "a", sequence: 2, dtstamp: "20261203T000000Z", summary: "직무교육(제목 변경)" }]),
    );
    for (const res of [seq, title]) expect(res.body).toMatchObject({ createdCandidates: 0, skippedDuplicates: 1 });
    expect(candidates().map((c) => c.status)).toEqual(["pending"]);
    expect((await candidate(first.body.candidateIds[0])).status).toBe("PENDING_REVIEW");
  });

  it("등록한 적 없는 일정이 취소로 오면 후보가 생기지 않고 pending 후보는 제외된다", async () => {
    await upload(ics([{ uid: "a" }]));
    const res = await upload(ics([{ uid: "a", sequence: 1, status: "CANCELLED" }]));
    expect(res.body).toMatchObject({ createdCandidates: 0, cancelledEvents: 0, candidateIds: [] });
    expect(candidates().map((c) => c.status)).toEqual(["dismissed"]);
  });

  it("등록한 일정이 취소되면 CANCEL 후보(대상 일정 시간 복사)", async () => {
    const first = await upload(ics([{ uid: "a" }]));
    const eventRow = markRegistered(first.body.candidateIds[0]);
    const res = await upload(ics([{ uid: "a", sequence: 1, status: "CANCELLED" }]));
    expect(res.body).toMatchObject({ createdCandidates: 0, cancelledEvents: 1 });
    const cancel = candidates().at(-1)!;
    expect(cancel).toMatchObject({
      change_type: "CANCEL",
      status: "pending",
      target_event_id: eventRow,
      base_event_revision: 1,
      start_utc: candidates()[0]!.start_utc,
      end_utc: candidates()[0]!.end_utc,
    });
    expect(res.body.candidateIds).toEqual([`CND_${cancel.public_id}`]);
    // 같은 취소를 다시 받아도 또 만들지 않는다.
    const again = await upload(ics([{ uid: "a", sequence: 1, status: "CANCELLED" }]));
    expect(again.body).toMatchObject({ cancelledEvents: 0, skippedDuplicates: 1 });
  });

  it("취소 후보를 반영하기 전에 취소가 철회되면 취소 후보가 제외되고 새 후보는 없다", async () => {
    const first = await upload(ics([{ uid: "a" }]));
    markRegistered(first.body.candidateIds[0]);
    await upload(ics([{ uid: "a", sequence: 1, status: "CANCELLED" }]));
    const res = await upload(ics([{ uid: "a", sequence: 2, status: "CONFIRMED" }]));
    expect(res.body).toMatchObject({ createdCandidates: 0, updatedCandidates: 0, skippedDuplicates: 1 });
    expect(candidates().map((c) => [c.change_type, c.status])).toEqual([
      ["CREATE", "applied"],
      ["CANCEL", "dismissed"],
    ]);
  });

  it("등록 뒤 사용자가 삭제한 일정을 다시 수집하면 새 후보 1개, 사용자가 제외한 후보는 다시 나오지 않는다", async () => {
    const text = ics([{ uid: "a" }, { uid: "b", start: "20270111T100000", end: "20270111T110000" }]);
    const first = await upload(text);
    const [a, b] = first.body.candidateIds as string[];
    markDeleted(markRegistered(a!));
    t.db.conn
      .prepare("UPDATE event_candidates SET status = 'dismissed', reviewed_at = ? WHERE public_id = ?")
      .run(t.clock.now(), b!.slice(4));
    const res = await upload(text);
    expect(res.body).toMatchObject({ createdCandidates: 1, skippedDuplicates: 1 });
    expect(res.body.candidateIds).toHaveLength(1);
    expect(candidates().at(-1)).toMatchObject({ change_type: "CREATE", status: "pending" });
  });

  it("시간이 바뀐 ICS는 UPDATE 후보 1개, 예전 ICS를 다시 넣어도 되돌아가지 않는다", async () => {
    const old = ics([{ uid: "a" }]);
    const first = await upload(old);
    const eventRow = markRegistered(first.body.candidateIds[0]);
    const changed = await upload(
      ics([{ uid: "a", sequence: 1, start: "20270110T150000", end: "20270110T170000", dtstamp: "20261205T000000Z" }]),
    );
    expect(changed.body).toMatchObject({ createdCandidates: 0, updatedCandidates: 1 });
    expect(candidates().at(-1)).toMatchObject({
      change_type: "UPDATE",
      target_event_id: eventRow,
      base_event_revision: 1,
    });

    const back = await upload(old);
    expect(back.body).toMatchObject({ createdCandidates: 0, updatedCandidates: 0, skippedDuplicates: 1 });
    expect(candidates()).toHaveLength(2);
    expect(candidates().at(-1)!.status).toBe("pending");
  });

  it("장소가 바뀌어도 UPDATE 후보", async () => {
    const first = await upload(ics([{ uid: "a", location: "본관" }]));
    markRegistered(first.body.candidateIds[0]);
    const res = await upload(ics([{ uid: "a", sequence: 1, location: "별관" }]));
    expect(res.body.updatedCandidates).toBe(1);
  });

  it("매일 반복 1년은 100개까지, 나머지는 errors", async () => {
    const res = await upload(
      ics([{ uid: "daily", rrule: "FREQ=DAILY;COUNT=400", start: "20270101T090000", end: "20270101T100000" }]),
      {
        rangeStart: "2027-01-01",
        rangeEnd: "2027-12-31",
      },
    );
    expect(res.status).toBe(201);
    expect(res.body.createdCandidates).toBe(100);
    expect(res.body.errors).toEqual([{ uid: "daily", reason: expect.any(String) }]);
  });

  it("반복 일정은 기간 안의 회차만 펼치고 EXDATE와 RECURRENCE-ID 변경을 반영한다", async () => {
    const text = [
      ics([
        {
          uid: "weekly",
          start: "20270104T140000",
          end: "20270104T150000",
          rrule: "FREQ=WEEKLY;COUNT=10",
          extra: ["EXDATE;TZID=Asia/Seoul:20270111T140000"],
        },
        {
          uid: "weekly",
          start: "20270119T160000",
          end: "20270119T170000",
          extra: ["RECURRENCE-ID;TZID=Asia/Seoul:20270118T140000"],
        },
      ]),
    ][0]!;
    const res = await upload(text, { rangeStart: "2027-01-01", rangeEnd: "2027-01-31" });
    // 1/4, (1/11 제외), 1/18→1/19 16시, 1/25
    expect(res.body.totalEvents).toBe(3);
    const starts = candidates().map((c) => new Date(c.start_utc! * 1000).toISOString());
    expect(starts).toEqual(["2027-01-04T05:00:00.000Z", "2027-01-19T07:00:00.000Z", "2027-01-25T05:00:00.000Z"]);
  });

  it("시간대 없는 시각은 TIMEZONE_UNCLEAR이고 start·end가 null", async () => {
    const floating = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Example//KR",
      "BEGIN:VEVENT",
      "UID:floating",
      "DTSTAMP:20261201T000000Z",
      "DTSTART:20270110T090000",
      "DTEND:20270110T100000",
      "SUMMARY:시간대 없는 일정",
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ].join("\r\n");
    const res = await upload(floating);
    const c = await candidate(res.body.candidateIds[0]);
    expect(c.start).toBeNull();
    expect(c.end).toBeNull();
    expect(c.timeZone).toBeNull();
    expect(c.confirmationReasons).toContain("TIMEZONE_UNCLEAR");
    expect((c.description as string).split("\n")[0]).toBe("원문 시각: 20270110T090000");

    const withDefault = await upload(floating.replace("UID:floating", "UID:floating-2"), {
      ...RANGE,
      defaultTimeZone: "Asia/Seoul",
    });
    const d = await candidate(withDefault.body.candidateIds[0]);
    expect(d.start).toBe("2027-01-10T09:00:00+09:00");
    expect(d.confirmationReasons).not.toContain("TIMEZONE_UNCLEAR");
  });

  it("UTC 시각(Z)은 그대로 읽는다", async () => {
    const text = ics([{ uid: "z" }]).replace(
      "DTSTART;TZID=Asia/Seoul:20270110T140000\r\nDTEND;TZID=Asia/Seoul:20270110T160000",
      "DTSTART:20270110T050000Z\r\nDTEND:20270110T070000Z",
    );
    const res = await upload(text);
    expect(candidates()[0]).toMatchObject({
      start_utc: Date.UTC(2027, 0, 10, 5) / 1000,
      end_utc: Date.UTC(2027, 0, 10, 7) / 1000,
    });
    expect(res.status).toBe(201);
  });

  it("종일 일정의 종료일이 하루 늘거나 줄지 않는다", async () => {
    await upload(ics([{ uid: "vacation", start: "20270124", end: "20270126", summary: "연수" }]), {
      ...RANGE,
      defaultTimeZone: "Asia/Seoul",
    });
    expect(candidates()[0]).toMatchObject({ all_day_start_on: "2027-01-24", all_day_end_on: "2027-01-26" });
    await upload(ics([{ uid: "one-day", start: "20270201", end: null }]));
    expect(candidates()[1]).toMatchObject({ all_day_start_on: "2027-02-01", all_day_end_on: "2027-02-02" });
  });

  describe("URL", () => {
    it("https URL을 수집하고 URL은 암호화해 저장한다", async () => {
      https.replies.set(FEED, { body: ics([{ uid: "a" }]) });
      const res = await json({ url: FEED });
      expect(res.status).toBe(201);
      expect(res.body.origin).toBe("ICS_URL");
      expect(https.get.mock.calls[0]![0].address).toBe("93.184.216.34");
      const plain = Buffer.from("calendar.example.org");
      for (const table of ["sources", "calendar_sources", "calendar_imports"]) {
        for (const row of t.db.conn.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]) {
          for (const v of Object.values(row)) {
            if (Buffer.isBuffer(v)) expect(v.includes(plain)).toBe(false);
            if (typeof v === "string") expect(v).not.toContain("example.org");
          }
        }
      }
      const key = t.app.get(FieldCrypto).hmac(FEED, "ics-url").toString("hex");
      expect(
        t.db.conn.prepare("SELECT 1 FROM calendar_sources WHERE kind = 'ics' AND source_key = ?").get(key),
      ).toBeDefined();
      const again = await json({ url: FEED });
      expect(again.body.sourceId).toBe(res.body.sourceId);
    });

    it.each([
      ["http://calendar.example.org/edu.ics"],
      ["https://calendar.example.org:8443/edu.ics"],
      ["https://user:pw@calendar.example.org/edu.ics"],
      ["ftp://calendar.example.org/edu.ics"],
      ["https://127.0.0.1/edu.ics"],
      ["https://[::1]/edu.ics"],
    ])("%s는 400 URL_NOT_ALLOWED", async (url) => {
      const res = await json({ url });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("URL_NOT_ALLOWED");
      expect(https.get).not.toHaveBeenCalled();
    });

    it.each([
      ["10.0.0.5"],
      ["192.168.0.10"],
      ["127.0.0.1"],
      ["169.254.169.254"],
      ["::1"],
      ["fe80::1"],
      ["fd00::1"],
      ["::ffff:10.0.0.1"],
    ])("이름이 %s를 가리키면 400", async (ip) => {
      dns.hosts.set("calendar.example.org", ["93.184.216.34", ip]);
      const res = await json({ url: FEED });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("URL_NOT_ALLOWED");
      expect(https.get).not.toHaveBeenCalled();
    });

    it("리디렉션으로 사설 주소에 가도 400", async () => {
      dns.hosts.set("internal.example.org", ["10.1.2.3"]);
      https.replies.set(FEED, { status: 302, headers: { location: "https://internal.example.org/x.ics" } });
      const res = await json({ url: FEED });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("URL_NOT_ALLOWED");
      expect(https.get).toHaveBeenCalledTimes(1);
    });

    it("리디렉션은 3번까지 따라간다", async () => {
      const hop = (n: number) => `https://calendar.example.org/hop${n}.ics`;
      https.replies.set(FEED, { status: 301, headers: { location: hop(1) } });
      https.replies.set(hop(1), { status: 302, headers: { location: "/hop2.ics" } });
      https.replies.set(hop(2), { status: 307, headers: { location: hop(3) } });
      https.replies.set(hop(3), { body: ics([{ uid: "a" }]) });
      expect((await json({ url: FEED })).status).toBe(201);

      https.replies.set(hop(3), { status: 302, headers: { location: hop(4) } });
      https.replies.set(hop(4), { body: ics([{ uid: "a" }]) });
      expect((await json({ url: FEED })).status).toBe(502);
    });

    it("응답이 5MB를 넘으면(압축 해제 뒤) 413", async () => {
      const big = Buffer.alloc(6 * 1024 * 1024, 0x41);
      https.replies.set(FEED, { headers: { "content-encoding": "gzip" }, body: gzipSync(big) });
      expect((await json({ url: FEED })).status).toBe(413);
    });

    it("gzip 응답을 풀어 읽는다", async () => {
      https.replies.set(FEED, { headers: { "content-encoding": "gzip" }, body: gzipSync(ics([{ uid: "a" }])) });
      expect((await json({ url: FEED })).body.createdCandidates).toBe(1);
    });

    it.each([[404], [500]])("응답 %s는 502 EXTERNAL_UNAVAILABLE", async (status) => {
      https.replies.set(FEED, { status });
      const res = await json({ url: FEED });
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("EXTERNAL_UNAVAILABLE");
    });

    it("이름 조회 실패는 502", async () => {
      expect((await json({ url: "https://unknown.example.org/a.ics" })).status).toBe(502);
    });
  });

  describe("메일 첨부", () => {
    const seedMail = (imported: boolean) => {
      const sources = t.app.get(SourceService);
      const content = Buffer.from(ics([{ uid: "mail-a" }]));
      const { source } = sources.register({
        sourceType: "MAIL_GMAIL",
        title: "교육 초대",
        text: "김로비 님, 초대장을 보냅니다.",
        sender: null,
        receivedAt: null,
        fileName: null,
        mimeType: null,
        attachments: [{ fileName: "invite.ics", mimeType: "text/calendar", sizeBytes: content.length, partId: "1" }],
        gmail: { messageId: "m1", threadId: "m1" },
      });
      const att = sources.attachmentsOf(source.id)[0]!;
      if (imported) sources.storeAttachmentContents([{ publicId: att.publicId, content }]);
      return { sourceId: `SRC_${source.publicId}`, attachmentId: `ATT_${att.publicId}` };
    };

    it("메일의 ICS 첨부를 수집한다", async () => {
      const ids = seedMail(true);
      const res = await json(ids);
      expect(res.status).toBe(201);
      expect(res.body.origin).toBe("MAIL_ATTACHMENT");
      expect(res.body.createdCandidates).toBe(1);
      expect(res.body.sourceId).not.toBe(ids.sourceId);
    });

    it("가져오지 않은 첨부는 400", async () => {
      expect((await json(seedMail(false))).status).toBe(400);
    });

    it("없는 출처·첨부는 404", async () => {
      const ids = seedMail(true);
      expect((await json({ ...ids, attachmentId: "ATT_00000000-0000-4000-8000-000000000000" })).status).toBe(404);
      expect((await json({ ...ids, sourceId: "SRC_00000000-0000-4000-8000-000000000000" })).status).toBe(404);
    });

    it("attachmentId 없이 sourceId만 보내면 400", async () => {
      expect((await json({ sourceId: seedMail(true).sourceId })).status).toBe(400);
    });
  });
});
