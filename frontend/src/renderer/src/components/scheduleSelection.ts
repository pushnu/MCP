export interface DateParts {
  year: string;
  month: string;
  day: string;
}

export interface TimeParts {
  period: string;
  hour: string;
  minute: string;
}

export function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

export function parseDate(value = ""): DateParts {
  const [year = "", month = "", day = ""] = value.split("-");
  return { year, month, day };
}

export function parseTime(value = ""): TimeParts {
  const [hour, minute] = value.split(":");
  return value && minute
    ? { period: Number(hour) < 12 ? "am" : "pm", hour: String(Number(hour) % 12 || 12), minute }
    : { period: "", hour: "", minute: "" };
}

export function dateValue({ year, month, day }: DateParts): string {
  return year && month && day ? [year, month, day].join("-") : "";
}

export function timeValue({ period, hour, minute }: TimeParts): string {
  return period && hour && minute
    ? twoDigits((Number(hour) % 12) + (period === "pm" ? 12 : 0)) + ":" + minute
    : "";
}

export function hasTimeParts({ period, hour, minute }: TimeParts): boolean {
  return Boolean(period || hour || minute);
}

export function formatScheduleTime(value = ""): string {
  const [start, end] = value.split("–");
  if (start && end) return start + "–" + end;
  if (start) return "시작 " + start;
  if (end) return "종료 " + end;
  return "시간 미정";
}
