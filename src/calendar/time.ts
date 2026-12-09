/**
 * 일정 시각 변환은 이 파일에서만 한다(01 설계 7장). H-02가 여기에 더한다.
 * DB에는 초 단위 UTC와 IANA 시간대를 함께 둔다.
 */

import { ApiError } from "../common/api-error.js";

/** IANA 시간대 이름인지 */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz.length > 0;
  } catch {
    return false;
  }
}

/** YYYY-MM-DD 형식의 실제 날짜인지 (2026-02-30은 false) */
export function isRealDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** HH:MM (00:00~23:59)인지 */
export function isClockTime(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** utc(초) 순간에 그 시간대가 UTC보다 몇 초 앞서는지 */
export function offsetSeconds(utc: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utc * 1000));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) / 1000;
  return wall - utc;
}

/** 그 시간대의 벽시계 날짜·시각(YYYY-MM-DD, HH:MM) → 초 단위 UTC */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const [h, mi] = time.split(":").map(Number) as [number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi) / 1000;
  // 오프셋은 결과 순간에 따라 다르므로(일광 절약 시간) 한 번 더 맞춘다.
  const first = wall - offsetSeconds(wall, tz);
  const offset = offsetSeconds(first, tz);
  return wall - offset;
}

/** 초 단위 UTC → 그 시간대의 ISO 8601 (예: 2026-12-04T18:00:00+09:00) */
export function toZonedIso(utc: number, tz: string): string {
  const offset = offsetSeconds(utc, tz);
  const wall = new Date((utc + offset) * 1000).toISOString().slice(0, 19);
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 3600)).padStart(2, "0");
  const mm = String(Math.floor((abs % 3600) / 60)).padStart(2, "0");
  return `${wall}${sign}${hh}:${mm}`;
}

/** 이 PC의 시간대 (사용자 PC의 현지 날짜를 정할 때 쓴다). */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** 초 단위 UTC → 그 시간대의 날짜 (YYYY-MM-DD). 시간대를 주지 않으면 이 PC의 시간대 */
export function localDate(utc: number, tz: string = systemTimeZone()): string {
  return toZonedIso(utc, tz).slice(0, 10);
}

/** YYYY-MM-DD 날짜에 일수를 더한다 (음수면 뺀다). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** DB에 저장하는 일정 시각. 시간이 없으면 모두 null */
export interface DbTime {
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
}

export interface TimeInput {
  kind: string;
  allDay: boolean;
  start: string | null;
  end: string | null;
  timeZone: string | null;
}

/** 시각 한 점(DEADLINE·REMINDER)을 저장할 때의 길이. API의 end는 null이다. */
export const POINT_SECONDS = 60;

const ZONED_ISO = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

const invalid = (message: string) => new ApiError(400, "VALIDATION_ERROR", message);

/**
 * 오프셋이 있는 ISO 8601 시각 → 초 단위 UTC.
 * 오프셋은 그 순간 timeZone의 오프셋과 같아야 한다. 서머타임으로 없는 시각도 여기서 걸러진다.
 * 형식이 다르거나 맞지 않으면 null
 */
export function parseZonedIso(s: string, tz: string): number | null {
  const m = ZONED_ISO.exec(s);
  if (!m || !isRealDate(m[1]!)) return null;
  const [y, mo, d] = m[1]!.split("-").map(Number) as [number, number, number];
  const wall = Date.UTC(y, mo - 1, d, Number(m[2]), Number(m[3]), Number(m[4] ?? 0)) / 1000;
  const zone = m[5]!;
  const offset =
    zone === "Z" ? 0 : (zone.startsWith("-") ? -1 : 1) * (Number(zone.slice(1, 3)) * 3600 + Number(zone.slice(4)) * 60);
  const utc = wall - offset;
  return offsetSeconds(utc, tz) === offset ? utc : null;
}

/**
 * API의 시각(start·end·allDay·timeZone) → DB 값. 후보 수정(G-05)과 일정 등록·수정(H-01, H-03)이 함께 쓴다.
 * - start가 null이면 시간이 없는 것으로 저장한다(나머지도 모두 null).
 * - 종일은 날짜(YYYY-MM-DD)만 받고 end는 마지막 날의 다음 날이다. UTC 경계는 그 시간대의 자정이다.
 * - EVENT는 end가 있어야 하고 end > start. DEADLINE·REMINDER는 end를 무시하고 시작부터 1분(종일은 하루)으로 저장한다.
 * 맞지 않으면 400 VALIDATION_ERROR
 */
export function toDbTime(input: TimeInput): DbTime {
  const { kind, allDay, start, end, timeZone } = input;
  if (start === null) {
    if (end !== null && !POINT_KIND_SET.has(kind)) throw invalid("시작 시각 없이 종료 시각만 정할 수 없습니다.");
    return { startUtc: null, endUtc: null, timeZone: null, allDayStartOn: null, allDayEndOn: null };
  }
  if (timeZone === null || !isTimeZone(timeZone)) throw invalid("시간대를 함께 정해 주세요.");
  const point = POINT_KIND_SET.has(kind);
  if (!point && end === null) throw invalid("종료 시각을 정해 주세요.");

  if (allDay) {
    if (!isRealDate(start) || (!point && !isRealDate(end!))) {
      throw invalid("종일 일정은 날짜(YYYY-MM-DD)로 정해 주세요.");
    }
    const endOn = point ? addDays(start, 1) : end!;
    if (endOn <= start) throw invalid("종료 날짜는 시작 날짜의 다음 날 이후여야 합니다.");
    return {
      startUtc: zonedToUtc(start, "00:00", timeZone),
      endUtc: zonedToUtc(endOn, "00:00", timeZone),
      timeZone,
      allDayStartOn: start,
      allDayEndOn: endOn,
    };
  }

  const startUtc = parseZonedIso(start, timeZone);
  if (startUtc === null) throw invalid("시작 시각의 형식 또는 시간대 오프셋이 맞지 않습니다.");
  let endUtc = startUtc + POINT_SECONDS;
  if (!point) {
    const parsed = parseZonedIso(end!, timeZone);
    if (parsed === null) throw invalid("종료 시각의 형식 또는 시간대 오프셋이 맞지 않습니다.");
    if (parsed <= startUtc) throw invalid("종료 시각은 시작 시각보다 늦어야 합니다.");
    endUtc = parsed;
  }
  return { startUtc, endUtc, timeZone, allDayStartOn: null, allDayEndOn: null };
}

const POINT_KIND_SET = new Set(["DEADLINE", "REMINDER"]);
