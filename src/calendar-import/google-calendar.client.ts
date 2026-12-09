import { Inject, Injectable } from "@nestjs/common";
import { GoogleApi } from "../connector/google-api.js";

const BASE = "https://www.googleapis.com/calendar/v3/calendars";
/** 한 페이지에 받는 수 */
export const PAGE_SIZE = 250;

/** Google Calendar 일정(받은 JSON 중 쓰는 값만) */
export interface GoogleEventTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface GoogleEvent {
  id: string;
  iCalUID?: string;
  status?: string;
  summary?: string;
  location?: string;
  description?: string;
  start?: GoogleEventTime;
  end?: GoogleEventTime;
  updated?: string;
  recurringEventId?: string;
  originalStartTime?: GoogleEventTime;
}

export interface GoogleEventsPage {
  items: GoogleEvent[];
  nextPageToken: string | null;
  timeZone: string | null;
}

/** Google Calendar REST 읽기(GET만). 토큰과 signal은 GoogleAccess.withToken이 준다. */
@Injectable()
export class GoogleCalendarClient {
  constructor(@Inject(GoogleApi) private readonly api: GoogleApi) {}

  async events(
    token: string,
    q: { calendarId: string; timeMin: string; timeMax: string; keyword: string | null; pageToken: string | null },
    signal: AbortSignal,
  ): Promise<GoogleEventsPage> {
    const params = new URLSearchParams({
      singleEvents: "true",
      showDeleted: "true",
      maxResults: String(PAGE_SIZE),
      timeMin: q.timeMin,
      timeMax: q.timeMax,
    });
    if (q.keyword !== null) params.set("q", q.keyword);
    if (q.pageToken !== null) params.set("pageToken", q.pageToken);
    const json = (await this.api.get(
      `${BASE}/${encodeURIComponent(q.calendarId)}/events?${params.toString()}`,
      token,
      signal,
    )) as { items?: unknown; nextPageToken?: unknown; timeZone?: unknown };
    const items = Array.isArray(json.items)
      ? (json.items as GoogleEvent[]).filter((e) => typeof e?.id === "string")
      : [];
    return {
      items,
      nextPageToken: typeof json.nextPageToken === "string" ? json.nextPageToken : null,
      timeZone: typeof json.timeZone === "string" ? json.timeZone : null,
    };
  }
}
