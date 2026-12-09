import ICAL from "ical.js";
import { addDays, isRealDate, isTimeZone, POINT_SECONDS, zonedToUtc, type DbTime } from "../calendar/time.js";

/** 수집한 일정 한 건(G-01·G-02 공통). 저장 판단은 CandidateIngestService.ingestImported가 한다. */
export interface ImportEvent {
  /** UID|RECURRENCE-ID (HMAC으로 바꿔 저장한다) */
  itemKey: string;
  uid: string;
  cancelled: boolean;
  kind: "EVENT" | "REMINDER";
  title: string;
  location: string | null;
  description: string | null;
  time: DbTime;
  /** 시각을 확정하지 못했을 때 원문 시각 */
  unclearTime: string | null;
  /** 앞뒤 비교 값. 자릿수를 맞춘 문자열 */
  order: string;
}

export interface DateRange {
  /** YYYY-MM-DD */
  start: string;
  /** YYYY-MM-DD (포함) */
  end: string;
}

export interface ParseResult {
  events: ImportEvent[];
  errors: { uid: string; reason: string }[];
  /** 캘린더 식별자(X-WR-RELCALID 또는 PRODID|X-WR-CALNAME). 없으면 null */
  calendarId: string | null;
}

/** 반복 일정 하나에서 펼칠 최대 회차 */
export const MAX_OCCURRENCES = 100;
/** 반복 계산이 끝나지 않는 규칙을 막는 상한 */
const MAX_ITERATIONS = 50_000;
const MAX_TITLE = 200;
const MAX_LOCATION = 200;
const MAX_DESCRIPTION = 2000;

export class IcsParseError extends Error {}

const pad = (n: number, width: number): string => String(Math.max(0, Math.trunc(n))).padStart(width, "0");
/** SEQUENCE(10자리)|DTSTAMP(12자리) */
const orderOf = (sequence: number, stamp: number): string => `${pad(sequence, 10)}|${pad(stamp, 12)}`;

const clip = (s: string | null, max: number): string | null => {
  if (s === null) return null;
  const t = s.trim();
  if (t === "") return null;
  return Array.from(t).slice(0, max).join("");
};

const ymd = (t: ICAL.Time): string =>
  `${String(t.year).padStart(4, "0")}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
const hm = (t: ICAL.Time): string => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;

/** 시각 하나를 UTC로. 정할 수 없으면 null(시간대 확인 필요) */
interface Resolved {
  utc: number;
  timeZone: string;
}

/**
 * ICS 해석기. 반복(RRULE)은 기간 안에서 최대 100회차, EXDATE와 RECURRENCE-ID 변경을 반영한다.
 * TZID가 IANA 이름이면 Intl로 바꾸고, 아니면 파일의 VTIMEZONE을 쓴다. 시간대가 없으면 defaultTimeZone을 쓰고,
 * 그것도 없으면 시각을 비워 확인 필요로 둔다.
 */
export class IcsParser {
  parse(text: string, range: DateRange, defaultTimeZone: string | null, fallbackZone: string): ParseResult {
    let root: ICAL.Component;
    try {
      root = new ICAL.Component(ICAL.parse(text) as unknown[]);
    } catch {
      throw new IcsParseError("ics is not parseable");
    }
    if (root.name !== "vcalendar") throw new IcsParseError("not a calendar");

    const zones = new Map<string, ICAL.Timezone>();
    for (const vtz of root.getAllSubcomponents("vtimezone")) {
      const tzid = vtz.getFirstPropertyValue("tzid");
      if (typeof tzid === "string") zones.set(tzid, new ICAL.Timezone(vtz));
    }
    const ctx = new Context(zones, defaultTimeZone, fallbackZone, range);

    const vevents = root.getAllSubcomponents("vevent");
    const masters = new Map<string, ICAL.Component>();
    const exceptions = new Map<string, ICAL.Component[]>();
    const errors: ParseResult["errors"] = [];
    for (const v of vevents) {
      const uid = v.getFirstPropertyValue("uid");
      if (typeof uid !== "string" || uid.trim() === "") {
        errors.push({ uid: "", reason: "UID가 없는 일정입니다." });
        continue;
      }
      if (v.hasProperty("recurrence-id")) exceptions.set(uid, [...(exceptions.get(uid) ?? []), v]);
      else if (!masters.has(uid)) masters.set(uid, v);
    }

    const events: ImportEvent[] = [];
    const uids = new Set([...masters.keys(), ...exceptions.keys()]);
    for (const uid of uids) {
      try {
        events.push(...ctx.expand(uid, masters.get(uid) ?? null, exceptions.get(uid) ?? [], errors));
      } catch {
        errors.push({ uid, reason: "일정을 읽지 못했습니다." });
      }
    }

    const relcal = root.getFirstPropertyValue("x-wr-relcalid");
    const prodid = root.getFirstPropertyValue("prodid");
    const calname = root.getFirstPropertyValue("x-wr-calname");
    const calendarId =
      typeof relcal === "string" && relcal.trim() !== ""
        ? `relcalid:${relcal.trim()}`
        : typeof calname === "string" && calname.trim() !== ""
          ? `name:${typeof prodid === "string" ? prodid.trim() : ""}|${calname.trim()}`
          : null;
    return { events, errors, calendarId };
  }
}

class Context {
  private readonly rangeStartUtc: number;
  private readonly rangeEndUtc: number;

  constructor(
    private readonly zones: Map<string, ICAL.Timezone>,
    private readonly defaultTimeZone: string | null,
    private readonly fallbackZone: string,
    range: DateRange,
  ) {
    const zone = defaultTimeZone ?? fallbackZone;
    this.rangeStartUtc = zonedToUtc(range.start, "00:00", zone);
    this.rangeEndUtc = zonedToUtc(addDays(range.end, 1), "00:00", zone);
  }

  expand(
    uid: string,
    master: ICAL.Component | null,
    exceptions: ICAL.Component[],
    errors: ParseResult["errors"],
  ): ImportEvent[] {
    const byRecurrence = new Map<string, ICAL.Component>();
    for (const ex of exceptions) {
      const rid = ex.getFirstProperty("recurrence-id");
      if (rid) byRecurrence.set(this.recurrenceKey(rid), ex);
    }
    const out: ImportEvent[] = [];
    const used = new Set<string>();

    if (master) {
      const event = new ICAL.Event(master);
      if (event.isRecurring()) {
        const dtstart = master.getFirstProperty("dtstart")!;
        const tzid = paramTzid(dtstart);
        const it = event.iterator();
        let count = 0;
        for (let i = 0; i < MAX_ITERATIONS; i++) {
          const occ = it.next();
          if (!occ) break;
          const startUtc = this.approxUtc(occ, tzid);
          if (startUtc >= this.rangeEndUtc) break;
          const key = this.timeKey(occ, tzid);
          const ex = byRecurrence.get(key);
          if (ex) used.add(key);
          const item = ex ? this.single(uid, ex, key) : this.occurrence(uid, master, occ, key);
          const itemStart = item ? this.rangeUtc(item) : startUtc;
          if (itemStart < this.rangeStartUtc || itemStart >= this.rangeEndUtc) continue;
          if (count >= MAX_OCCURRENCES) {
            errors.push({ uid, reason: `반복 회차가 ${MAX_OCCURRENCES}개를 넘어 나머지는 읽지 않았습니다.` });
            break;
          }
          if (item) out.push(item);
          count++;
        }
      } else {
        const item = this.single(uid, master, "");
        if (item && this.inRange(item)) out.push(item);
      }
    }
    // 펼친 회차에 없는 변경 회차(기간 밖에서 옮겨 온 것 등)
    for (const [key, ex] of byRecurrence) {
      if (used.has(key)) continue;
      const item = this.single(uid, ex, key);
      if (item && this.inRange(item)) out.push(item);
    }
    return out;
  }

  private inRange(item: ImportEvent): boolean {
    const start = this.rangeUtc(item);
    return start >= this.rangeStartUtc && start < this.rangeEndUtc;
  }

  /** 기간 판단에 쓸 시작 시각. 시각을 모르면 원문 날짜를 기본 시간대로 본다. */
  private rangeUtc(item: ImportEvent): number {
    if (item.time.startUtc !== null) return item.time.startUtc;
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(item.unclearTime ?? "");
    return m ? zonedToUtc(`${m[1]}-${m[2]}-${m[3]}`, "00:00", this.defaultTimeZone ?? this.fallbackZone) : 0;
  }

  /** 반복이 아닌 일정 또는 변경 회차 */
  private single(uid: string, v: ICAL.Component, recurrenceKey: string): ImportEvent | null {
    const dtstart = v.getFirstProperty("dtstart");
    if (!dtstart) throw new Error("missing dtstart");
    const start = dtstart.getFirstValue() as ICAL.Time;
    const tzid = paramTzid(dtstart);
    const end = this.endOf(v, start);
    return this.build(uid, v, recurrenceKey, start, tzid, end);
  }

  /** 반복의 한 회차: 시작은 회차 시각, 길이는 원본과 같다. */
  private occurrence(uid: string, master: ICAL.Component, occ: ICAL.Time, key: string): ImportEvent | null {
    const dtstart = master.getFirstProperty("dtstart")!;
    const start = dtstart.getFirstValue() as ICAL.Time;
    const end = this.endOf(master, start);
    let occEnd: ICAL.Time | null = null;
    if (end) {
      occEnd = occ.clone();
      occEnd.addDuration(end.subtractDate(start));
    }
    return this.build(uid, master, key, occ, paramTzid(dtstart), occEnd);
  }

  private endOf(v: ICAL.Component, start: ICAL.Time): ICAL.Time | null {
    const dtend = v.getFirstPropertyValue("dtend");
    if (dtend instanceof ICAL.Time) return dtend;
    const duration = v.getFirstPropertyValue("duration");
    if (duration instanceof ICAL.Duration) {
      const end = start.clone();
      end.addDuration(duration);
      return end;
    }
    return null;
  }

  private build(
    uid: string,
    v: ICAL.Component,
    recurrenceKey: string,
    start: ICAL.Time,
    tzid: string | null,
    end: ICAL.Time | null,
  ): ImportEvent {
    const status = String(v.getFirstPropertyValue("status") ?? "").toUpperCase();
    const sequence = Number(v.getFirstPropertyValue("sequence") ?? 0);
    const stampValue = v.getFirstPropertyValue("dtstamp");
    const stamp = stampValue instanceof ICAL.Time ? stampValue.toUnixTime() : 0;
    const title = clip(text(v, "summary"), MAX_TITLE) ?? "(제목 없음)";
    const location = clip(text(v, "location"), MAX_LOCATION);
    let description = text(v, "description");

    let time: DbTime;
    let kind: ImportEvent["kind"] = "EVENT";
    let unclearTime: string | null = null;
    if (start.isDate) {
      const zone = this.defaultTimeZone ?? this.fallbackZone;
      const startOn = ymd(start);
      const endOn = end?.isDate && ymd(end) > startOn ? ymd(end) : addDays(startOn, 1);
      if (!isRealDate(startOn)) throw new Error("bad date");
      time = {
        startUtc: zonedToUtc(startOn, "00:00", zone),
        endUtc: zonedToUtc(endOn, "00:00", zone),
        timeZone: zone,
        allDayStartOn: startOn,
        allDayEndOn: endOn,
      };
    } else {
      const s = this.resolve(start, tzid);
      if (s === null) {
        unclearTime = start.toICALString();
        description = `원문 시각: ${unclearTime}${description ? `\n${description}` : ""}`;
        time = { startUtc: null, endUtc: null, timeZone: null, allDayStartOn: null, allDayEndOn: null };
      } else {
        const e = end && !end.isDate ? this.resolve(end, endTzid(v) ?? tzid) : null;
        let endUtc = e?.utc ?? null;
        if (endUtc === null || endUtc <= s.utc) {
          kind = "REMINDER";
          endUtc = s.utc + POINT_SECONDS;
        }
        time = { startUtc: s.utc, endUtc, timeZone: s.timeZone, allDayStartOn: null, allDayEndOn: null };
      }
    }
    return {
      itemKey: `${uid}|${recurrenceKey}`,
      uid,
      cancelled: status === "CANCELLED",
      kind,
      title,
      location,
      description: clip(description, MAX_DESCRIPTION),
      time,
      unclearTime,
      order: orderOf(Number.isFinite(sequence) ? sequence : 0, stamp),
    };
  }

  /** 벽시계 시각 → UTC. Z, IANA TZID, 파일의 VTIMEZONE, 기본 시간대 순으로 본다. 정할 수 없으면 null */
  private resolve(t: ICAL.Time, tzid: string | null): Resolved | null {
    if (t.zone === ICAL.Timezone.utcTimezone || t.zone?.tzid === "UTC") {
      return { utc: Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second) / 1000, timeZone: "UTC" };
    }
    if (tzid !== null && isTimeZone(tzid)) return { utc: zonedToUtc(ymd(t), hm(t), tzid) + t.second, timeZone: tzid };
    const vtz = tzid === null ? undefined : this.zones.get(tzid);
    if (vtz) {
      const local = ICAL.Time.fromData(
        { year: t.year, month: t.month, day: t.day, hour: t.hour, minute: t.minute, second: t.second },
        vtz,
      );
      return { utc: local.toUnixTime(), timeZone: this.defaultTimeZone ?? this.fallbackZone };
    }
    if (this.defaultTimeZone !== null) {
      return { utc: zonedToUtc(ymd(t), hm(t), this.defaultTimeZone) + t.second, timeZone: this.defaultTimeZone };
    }
    return null;
  }

  /** 기간 판단용 대략의 UTC(시간대를 모르면 기본 시간대로 본다) */
  private approxUtc(t: ICAL.Time, tzid: string | null): number {
    if (t.isDate) return zonedToUtc(ymd(t), "00:00", this.defaultTimeZone ?? this.fallbackZone);
    return (
      this.resolve(t, tzid)?.utc ?? zonedToUtc(ymd(t), hm(t), this.defaultTimeZone ?? this.fallbackZone) + t.second
    );
  }

  /** 회차를 가리키는 키: 종일은 날짜, 시각은 UTC(모르면 벽시계 그대로) */
  private timeKey(t: ICAL.Time, tzid: string | null): string {
    if (t.isDate) return ymd(t).replaceAll("-", "");
    const r = this.resolve(t, tzid);
    if (!r) return t.toICALString();
    return new Date(r.utc * 1000).toISOString().replace(/[-:]/g, "").replace(".000", "");
  }

  private recurrenceKey(prop: ICAL.Property): string {
    return this.timeKey(prop.getFirstValue() as ICAL.Time, paramTzid(prop));
  }
}

function paramTzid(prop: ICAL.Property): string | null {
  const tzid = prop.getParameter("tzid");
  return typeof tzid === "string" && tzid !== "" ? tzid : null;
}

function endTzid(v: ICAL.Component): string | null {
  const dtend = v.getFirstProperty("dtend");
  return dtend ? paramTzid(dtend) : null;
}

function text(v: ICAL.Component, name: string): string | null {
  const value = v.getFirstPropertyValue(name);
  return typeof value === "string" ? value : null;
}
