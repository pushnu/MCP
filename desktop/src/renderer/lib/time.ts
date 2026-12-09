// 화면의 날짜·시각은 모두 한국 시간(Asia/Seoul, UTC+9, 서머타임 없음)으로 보여주고 보낸다.

export const KST_OFFSET = "+09:00";
const DAY_MS = 24 * 60 * 60 * 1000;

export interface KstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** ISO 시각이나 YYYY-MM-DD를 한국 시간 기준 값으로 나눈다. 날짜만 있으면 0시로 본다. */
export function kstParts(value: string): KstParts {
  const d = DATE_ONLY.exec(value);
  if (d) return { year: Number(d[1]), month: Number(d[2]), day: Number(d[3]), hour: 0, minute: 0 };
  const shifted = new Date(new Date(value).getTime() + 9 * 60 * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function dateKey(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** 한국 시간 기준 날짜(YYYY-MM-DD). */
export function kstDateKey(value: string): string {
  const p = kstParts(value);
  return dateKey(p.year, p.month, p.day);
}

/** 11.29 */
export const formatMonthDay = (iso: string) => {
  const p = kstParts(iso);
  return `${pad(p.month)}.${pad(p.day)}`;
};

/** 2026.11.29 */
export const formatDot = (iso: string) => {
  const p = kstParts(iso);
  return `${p.year}.${pad(p.month)}.${pad(p.day)}`;
};

/** 22:05 */
export const formatClock = (iso: string) => {
  const p = kstParts(iso);
  return `${pad(p.hour)}:${pad(p.minute)}`;
};

/** 2026. 11. 29. 오후 9:53 */
export function formatStamp(iso: string): string {
  const p = kstParts(iso);
  const ampm = p.hour < 12 ? "오전" : "오후";
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${p.year}. ${p.month}. ${p.day}. ${ampm} ${h12}:${pad(p.minute)}`;
}

/** 432 KB */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 2026-12-05 · 시간 미정 / 2026-12-07 · 14:00–15:00 */
export function formatSchedule(start: string | null, end: string | null, allDay: boolean): string {
  if (start === null) return "날짜 미정";
  const day = kstDateKey(start);
  if (allDay || DATE_ONLY.test(start)) return `${day} · 시간 미정`;
  const from = formatClock(start);
  return end === null || DATE_ONLY.test(end) ? `${day} · ${from}` : `${day} · ${from}–${formatClock(end)}`;
}

// 일정 후보 입력 칸

export type AmPm = "" | "AM" | "PM";

export interface ScheduleForm {
  title: string;
  year: number | null;
  month: number | null;
  day: number | null;
  startAmPm: AmPm;
  startHour: number | null;
  startMinute: number | null;
  endAmPm: AmPm;
  endHour: number | null;
  endMinute: number | null;
  location: string;
}

export const EMPTY_FORM: ScheduleForm = {
  title: "",
  year: null,
  month: null,
  day: null,
  startAmPm: "",
  startHour: null,
  startMinute: null,
  endAmPm: "",
  endHour: null,
  endMinute: null,
  location: "",
};

function toTwelve(hour: number): { ampm: AmPm; hour: number } {
  return { ampm: hour < 12 ? "AM" : "PM", hour: hour % 12 === 0 ? 12 : hour % 12 };
}

function toTwentyFour(ampm: AmPm, hour: number): number {
  const h = hour % 12;
  return ampm === "PM" ? h + 12 : h;
}

/** 후보 값으로 입력 칸을 채운다. */
export function formFromCandidate(c: {
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  location: string | null;
}): ScheduleForm {
  const form: ScheduleForm = { ...EMPTY_FORM, title: c.title, location: c.location ?? "" };
  if (c.start === null) return form;
  const s = kstParts(c.start);
  Object.assign(form, { year: s.year, month: s.month, day: s.day });
  if (c.allDay || DATE_ONLY.test(c.start)) return form;
  const st = toTwelve(s.hour);
  Object.assign(form, { startAmPm: st.ampm, startHour: st.hour, startMinute: s.minute });
  if (c.end !== null && !DATE_ONLY.test(c.end)) {
    const e = kstParts(c.end);
    const et = toTwelve(e.hour);
    Object.assign(form, { endAmPm: et.ampm, endHour: et.hour, endMinute: e.minute });
  }
  return form;
}

export function hasDate(f: ScheduleForm): boolean {
  return f.year !== null && f.month !== null && f.day !== null && isValidDay(f.year, f.month, f.day);
}

export function hasStartTime(f: ScheduleForm): boolean {
  return f.startAmPm !== "" && f.startHour !== null && f.startMinute !== null;
}

function hasEndTime(f: ScheduleForm): boolean {
  return f.endAmPm !== "" && f.endHour !== null && f.endMinute !== null;
}

function partialEnd(f: ScheduleForm): boolean {
  return f.endAmPm !== "" || f.endHour !== null || f.endMinute !== null;
}

function partialStart(f: ScheduleForm): boolean {
  return f.startAmPm !== "" || f.startHour !== null || f.startMinute !== null;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isValidDay(year: number, month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

function nextDate(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day) + DAY_MS);
  return dateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export type PatchResult = { ok: true; body: Record<string, unknown> } | { ok: false; message: string };

/** 종료 시간을 고르지 않은 시간 일정의 길이(분). G-05·G-07은 EVENT에 종료 시각이 있어야 한다. */
export const DEFAULT_EVENT_MINUTES = 60;

/** 시각 한 점(마감·준비 알림). 종료 시각을 보내지 않는다. */
const POINT_KINDS = new Set(["DEADLINE", "REMINDER"]);

function addMinutes(date: string, minutes: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d) + minutes * 60 * 1000);
  return `${dateKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:00${KST_OFFSET}`;
}

/**
 * 입력 칸을 G-05·G-07 본문의 공통 값으로 바꾼다.
 * - 시작 시간이 없으면 종일 일정: start=날짜, end=다음 날.
 * - 시작 시간이 있으면 +09:00 시각과 Asia/Seoul. 종료를 고르지 않으면 1시간 뒤로 둔다(마감은 종료 없음).
 */
export function scheduleBody(f: ScheduleForm, kind: string = "EVENT"): PatchResult {
  const title = f.title.trim();
  if (title === "") return { ok: false, message: "일정 제목을 입력해 주세요." };
  if (title.length > 200) return { ok: false, message: "일정 제목은 200자까지 쓸 수 있어요." };
  if (!hasDate(f)) return { ok: false, message: "날짜를 골라 주세요." };
  if (f.location.length > 200) return { ok: false, message: "장소는 200자까지 쓸 수 있어요." };
  const year = f.year as number;
  const month = f.month as number;
  const day = f.day as number;
  const date = dateKey(year, month, day);
  const base = { title, location: f.location.trim(), timeZone: "Asia/Seoul" };

  if (!hasStartTime(f)) {
    if (partialStart(f) || partialEnd(f))
      return { ok: false, message: "시작 시간을 오전/오후·시·분 모두 골라 주세요." };
    return { ok: true, body: { ...base, allDay: true, start: date, end: nextDate(year, month, day) } };
  }
  const startMinutes = toTwentyFour(f.startAmPm, f.startHour as number) * 60 + (f.startMinute as number);
  const start = addMinutes(date, startMinutes);
  if (POINT_KINDS.has(kind)) return { ok: true, body: { ...base, allDay: false, start, end: null } };
  let end: string;
  if (hasEndTime(f)) {
    const endMinutes = toTwentyFour(f.endAmPm, f.endHour as number) * 60 + (f.endMinute as number);
    if (endMinutes <= startMinutes) return { ok: false, message: "종료 시간은 시작 시간보다 늦어야 해요." };
    end = addMinutes(date, endMinutes);
  } else if (partialEnd(f)) {
    return { ok: false, message: "종료 시간을 오전/오후·시·분 모두 골라 주세요." };
  } else {
    end = addMinutes(date, startMinutes + DEFAULT_EVENT_MINUTES);
  }
  return { ok: true, body: { ...base, allDay: false, start, end } };
}

/** G-05 일정 후보 수정 본문 */
export function candidatePatch(f: ScheduleForm, revision: number, kind: string = "EVENT"): PatchResult {
  const r = scheduleBody(f, kind);
  return r.ok ? { ok: true, body: { revision, ...r.body } } : r;
}

// 월간 달력

export interface MonthCell {
  key: string;
  day: number;
  inMonth: boolean;
}

/** 일요일부터 시작하는 주 단위 칸. 달이 걸친 주만 만든다(4~6주). */
export function monthGrid(year: number, month: number): MonthCell[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const start = first.getTime() - first.getUTCDay() * DAY_MS;
  const last = Date.UTC(year, month - 1, daysInMonth(year, month));
  const weeks: MonthCell[][] = [];
  for (let t = start; t <= last; t += 7 * DAY_MS) {
    const week: MonthCell[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(t + i * DAY_MS);
      week.push({
        key: dateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()),
        day: d.getUTCDate(),
        inMonth: d.getUTCMonth() + 1 === month,
      });
    }
    weeks.push(week);
  }
  return weeks;
}

/** 그 달 1일 0시부터 다음 달 1일 0시까지(한국 시간). */
export function monthRange(year: number, month: number): { start: string; end: string } {
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  return {
    start: `${dateKey(year, month, 1)}T00:00:00${KST_OFFSET}`,
    end: `${dateKey(next.y, next.m, 1)}T00:00:00${KST_OFFSET}`,
  };
}
