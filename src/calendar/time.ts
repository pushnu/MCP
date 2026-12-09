/**
 * 일정 시각 변환은 이 파일에서만 한다(01 설계 7장). H-02가 여기에 더한다.
 * DB에는 초 단위 UTC와 IANA 시간대를 함께 둔다.
 */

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
