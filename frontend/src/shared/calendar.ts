export interface CalendarRange {
  start: string;
  end: string;
}

interface CalendarEntry {
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  location: string | null;
  kind: "EVENT" | "DEADLINE" | "REMINDER";
}

export interface CalendarEvent extends CalendarEntry {
  eventId: string;
  start: string;
  description: string | null;
}

export interface ImportedCalendarCandidate extends CalendarEntry {
  candidateId: string;
  date?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  origin: { type: "ANALYSIS" | "ICS" | "GOOGLE_CALENDAR" | "MANUAL"; importId?: string | null };
}

export interface ManualCalendarInput {
  title: string;
  kind: "EVENT";
  date: string;
  startTime: string | null;
  endTime: string | null;
  timeZone: string;
  allDay: false;
  location: string | null;
  description: null;
  operationId: string;
}

export interface ManualCalendarResult {
  candidateId: string;
  revision: number;
  status: "PENDING_REVIEW";
}

export interface CalendarImport {
  createdCandidates: number;
  updatedCandidates: number;
  skippedDuplicates: number;
  errors: unknown[];
}

export type CalendarResult<T> = { status: "ok"; data: T } | { status: "error"; code: string };

export interface CalendarApi {
  list: (range: CalendarRange) => Promise<
    CalendarResult<{
      events: CalendarEvent[];
      candidates: ImportedCalendarCandidate[];
      unavailable?: ("events" | "candidates")[];
    }>
  >;
  importGoogle: (range: CalendarRange) => Promise<CalendarResult<CalendarImport>>;
  createCandidate: (input: ManualCalendarInput) => Promise<CalendarResult<ManualCalendarResult>>;
}
