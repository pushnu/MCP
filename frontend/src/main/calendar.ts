import type { BrowserWindow } from "electron";
import { backendRequest as request } from "./localBackend";
import type {
  CalendarEvent,
  CalendarImport,
  CalendarRange,
  CalendarResult,
  ImportedCalendarCandidate,
  ManualCalendarInput,
  ManualCalendarResult
} from "../shared/calendar";

async function listAll<T>(path: string, query: URLSearchParams): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  do {
    const page = await request<{ items: T[]; nextCursor: string | null }>(path + "?" + query);
    items.push(...page.items);
    if (!page.nextCursor) break;
    if (seen.has(page.nextCursor)) throw new Error("CALENDAR_REQUEST_FAILED");
    seen.add(page.nextCursor);
    query.set("cursor", page.nextCursor);
  } while (seen.size <= 100);
  if (seen.size > 100) throw new Error("CALENDAR_REQUEST_FAILED");
  return items;
}

function readRange(value: unknown): CalendarRange | undefined {
  if (!value || typeof value !== "object") return;
  const { start, end } = value as Partial<CalendarRange>;
  const instant = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
  if (
    typeof start !== "string" ||
    typeof end !== "string" ||
    !instant.test(start) ||
    !instant.test(end)
  )
    return;
  const duration = Date.parse(end) - Date.parse(start);
  if (!(duration > 0 && duration <= 45 * 86400000)) return;
  return { start, end };
}

function readManual(value: unknown): ManualCalendarInput | undefined {
  if (!value || typeof value !== "object") return;
  const { title, date, startTime, endTime, timeZone, location, operationId } =
    value as Partial<ManualCalendarInput>;
  const time = (item: unknown): item is string | null =>
    item === null || (typeof item === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item));
  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !time(startTime) ||
    !time(endTime) ||
    (startTime && endTime && endTime <= startTime) ||
    typeof timeZone !== "string" ||
    !timeZone ||
    (location !== null && typeof location !== "string") ||
    typeof operationId !== "string" ||
    !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(operationId)
  )
    return;
  const calendarDay = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(+calendarDay) || calendarDay.toISOString().slice(0, 10) !== date) return;
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    return;
  }
  return {
    title: title.trim(),
    date,
    startTime,
    endTime,
    timeZone,
    location: location?.trim() || null,
    operationId,
    kind: "EVENT",
    allDay: false,
    description: null
  };
}

function localDay(value: string): string {
  const dt = new Date(value);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate());
}

function candidateInRange(candidate: ImportedCalendarCandidate, range: CalendarRange): boolean {
  const first = localDay(range.start);
  const end = localDay(range.end);
  if (candidate.date && candidate.date >= first && candidate.date < end) return true;
  if (!candidate.start) return false;
  if (candidate.allDay) {
    return (
      candidate.start < end && (candidate.end ? candidate.end > first : candidate.start >= first)
    );
  }
  const start = Date.parse(candidate.start);
  return (
    start < Date.parse(range.end) &&
    (candidate.end
      ? Date.parse(candidate.end) > Date.parse(range.start)
      : start >= Date.parse(range.start))
  );
}

async function respond<T>(run: () => Promise<T>): Promise<CalendarResult<T>> {
  try {
    return { status: "ok", data: await run() };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    return {
      status: "error",
      code: /^[A-Z_]{4,60}$/.test(code) ? code : "CALENDAR_REQUEST_FAILED"
    };
  }
}

export function registerCalendar(window: BrowserWindow, rendererUrl: string): void {
  const listen = <I, T>(
    channel: string,
    parse: (value: unknown) => I | undefined,
    run: (input: I) => Promise<T>
  ): void => {
    window.webContents.ipc.handle(channel, (event, value: unknown) => {
      const input = parse(value);
      if (
        event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame?.url !== rendererUrl ||
        !input
      ) {
        return { status: "error", code: "VALIDATION_ERROR" };
      }
      return respond(() => run(input));
    });
  };
  listen("calendar:list", readRange, async ({ start, end }) => {
    const [events, candidates] = await Promise.allSettled([
      listAll<CalendarEvent>(
        "/api/calendar/events",
        new URLSearchParams({ start, end, limit: "100" })
      ),
      listAll<ImportedCalendarCandidate>(
        "/api/event-candidates",
        new URLSearchParams({ status: "PENDING_REVIEW", limit: "100" })
      )
    ]);
    const unavailable: ("events" | "candidates")[] = [];
    for (const [route, result] of [
      ["events", events],
      ["candidates", candidates]
    ] as const) {
      if (result.status === "fulfilled") continue;
      if (!(result.reason instanceof Error) || result.reason.message !== "NOT_FOUND") {
        throw result.reason;
      }
      unavailable.push(route);
    }
    return {
      events: events.status === "fulfilled" ? events.value : [],
      candidates:
        candidates.status === "fulfilled"
          ? candidates.value.filter((item) => candidateInRange(item, { start, end }))
          : [],
      unavailable
    };
  });
  listen("calendar:import-google", readRange, ({ start, end }) =>
    request<CalendarImport>("/api/calendar/imports/google", { timeMin: start, timeMax: end })
  );
  listen("calendar:create-candidate", readManual, async (input) => {
    const result = await request<ManualCalendarResult>("/api/event-candidates", input);
    if (
      result.status !== "PENDING_REVIEW" ||
      !result.candidateId ||
      !Number.isInteger(result.revision)
    ) {
      throw new Error("CALENDAR_REQUEST_FAILED");
    }
    return { candidateId: result.candidateId, revision: result.revision, status: result.status };
  });
}
