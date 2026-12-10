import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { ConnectorService } from "../connector/connector.service.js";
import { GoogleAccess } from "../connector/google-access.js";
import { GoogleHttpError } from "../connector/google-auth.api.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { addDays, isRealDate, isTimeZone, POINT_SECONDS, systemTimeZone, zonedToUtc } from "../calendar/time.js";
import type { ImportGoogleDto } from "./dto/import-google.dto.js";
import { GoogleCalendarClient, type GoogleEvent, type GoogleEventTime } from "./google-calendar.client.js";
import type { ImportEvent } from "./ics-parser.js";
import { ImportIngest } from "./import-ingest.js";
import type { ImportResponse } from "./responses.js";

/** 한 번에 읽는 최대 일정 수(03 보완점의 임의 값) */
export const MAX_GOOGLE_EVENTS = 2500;
const MAX_SPAN_SECONDS = 180 * 86_400;
const OFFSET = /(Z|[+-]\d{2}:\d{2})$/;
const MAX_TITLE = 200;
const MAX_LOCATION = 200;
const MAX_DESCRIPTION = 2000;

const invalid = (message: string, fields?: string[]): ApiError =>
  new ApiError(400, "VALIDATION_ERROR", message, fields ? { fields } : undefined);

const clip = (s: string | undefined, max: number): string | null => {
  const t = s?.trim() ?? "";
  return t === "" ? null : Array.from(t).slice(0, max).join("");
};

/** Google 호출 실패를 명세 코드로 바꾼다. 원문은 넣지 않는다. */
function calendarError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof GoogleHttpError && e.status === 429) {
    return new ApiError(429, "RATE_LIMITED", "Google 요청이 많습니다. 잠시 뒤 다시 시도해 주세요.");
  }
  if (e instanceof GoogleHttpError && e.apiDisabled) {
    return new ApiError(
      502,
      "GOOGLE_CALENDAR_API_ERROR",
      "Google Cloud 프로젝트에서 Google Calendar API가 꺼져 있습니다. API 및 서비스 → 라이브러리에서 Google Calendar API를 사용으로 바꿔 주세요.",
    );
  }
  return new ApiError(502, "GOOGLE_CALENDAR_API_ERROR", "Google 캘린더에서 응답을 받지 못했습니다.");
}

/** 회차를 가리키는 키: 날짜는 YYYYMMDD, 시각은 UTC(20270111T050000Z) */
function timeKey(t: GoogleEventTime | undefined): string {
  if (!t) return "";
  if (t.date) return t.date.replaceAll("-", "");
  if (t.dateTime) {
    const ms = Date.parse(t.dateTime);
    if (Number.isFinite(ms)) return new Date(ms).toISOString().replace(/[-:]/g, "").replace(".000", "");
  }
  return "";
}

@Injectable()
export class GoogleImportService {
  constructor(
    @Inject(GoogleAccess) private readonly google: GoogleAccess,
    @Inject(GoogleCalendarClient) private readonly client: GoogleCalendarClient,
    @Inject(ConnectorService) private readonly connectors: ConnectorService,
    @Inject(ImportIngest) private readonly ingest: ImportIngest,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /**
   * G-02 Google 일정 수집. 모든 페이지를 받은 뒤 G-01과 같은 판단으로 한 트랜잭션에 저장한다.
   * 중간에 실패하면 아무것도 저장하지 않는다.
   */
  async import(dto: ImportGoogleDto): Promise<ImportResponse & { calendarId: string }> {
    if (!OFFSET.test(dto.timeMin) || !OFFSET.test(dto.timeMax)) {
      throw invalid("timeMin·timeMax에 시간대 오프셋을 넣어 주세요.", ["timeMin", "timeMax"]);
    }
    const span = (Date.parse(dto.timeMax) - Date.parse(dto.timeMin)) / 1000;
    if (!(span >= 1)) throw invalid("timeMax는 timeMin보다 늦어야 합니다.", ["timeMax"]);
    if (span > MAX_SPAN_SECONDS) throw invalid("기간은 최대 180일입니다.", ["timeMax"]);
    const calendarId = dto.calendarId ?? "primary";

    let fetched: { items: GoogleEvent[]; timeZone: string | null };
    try {
      fetched = await this.google.withToken("CALENDAR_READ", async (token, signal) => {
        const items: GoogleEvent[] = [];
        let timeZone: string | null = null;
        let pageToken: string | null = null;
        do {
          const page = await this.client.events(
            token,
            { calendarId, timeMin: dto.timeMin, timeMax: dto.timeMax, keyword: dto.keyword ?? null, pageToken },
            signal,
          );
          items.push(...page.items);
          timeZone ??= page.timeZone;
          if (items.length > MAX_GOOGLE_EVENTS) {
            throw invalid("일정이 2,500개를 넘습니다. 기간을 줄여 주세요.", ["timeMin", "timeMax"]);
          }
          pageToken = page.nextPageToken;
        } while (pageToken !== null);
        return { items, timeZone };
      });
    } catch (e) {
      throw calendarError(e);
    }

    const email = this.connectors.googleAccountEmail() ?? "";
    const { events, errors } = toImportEvents(fetched.items, fetched.timeZone);
    const result = this.ingest.save({
      origin: "GOOGLE_CALENDAR",
      sourceType: "GOOGLE_CALENDAR",
      sourceKey: this.crypto.hmac(`${email}|${calendarId}`, "google-calendar").toString("hex"),
      title: "Google 캘린더 일정",
      calendarUrl: null,
      events,
      errors,
    });
    const { importId, ...rest } = result;
    return { importId, calendarId, ...rest };
  }
}

/** Google 일정 → 수집 일정. item_key는 iCalUID|originalStartTime, 앞뒤 순서는 updated다. */
export function toImportEvents(
  items: GoogleEvent[],
  calendarTimeZone: string | null,
): { events: ImportEvent[]; errors: { uid: string; reason: string }[] } {
  const zone = calendarTimeZone !== null && isTimeZone(calendarTimeZone) ? calendarTimeZone : systemTimeZone();
  // 취소된 회차는 iCalUID가 빠질 수 있어 같은 반복의 다른 회차·원본에서 찾는다.
  const uidOf = new Map<string, string>();
  for (const e of items) {
    if (e.iCalUID) {
      uidOf.set(e.id, e.iCalUID);
      if (e.recurringEventId) uidOf.set(e.recurringEventId, e.iCalUID);
    }
  }
  const events: ImportEvent[] = [];
  const errors: { uid: string; reason: string }[] = [];
  for (const e of items) {
    const uid =
      e.iCalUID ?? (e.recurringEventId ? uidOf.get(e.recurringEventId) : undefined) ?? uidOf.get(e.id) ?? e.id;
    const updated = Date.parse(e.updated ?? "");
    const order = String(Number.isFinite(updated) ? updated : 0).padStart(15, "0");
    const cancelled = e.status === "cancelled";
    const base = {
      itemKey: `${uid}|${timeKey(e.originalStartTime)}`,
      uid,
      cancelled,
      title: clip(e.summary, MAX_TITLE) ?? "(제목 없음)",
      location: clip(e.location, MAX_LOCATION),
      description: clip(e.description, MAX_DESCRIPTION),
      unclearTime: null,
      order,
    };
    if (cancelled) {
      // 취소된 회차는 시각이 없을 수 있다. 취소 판단은 연결된 일정의 시각을 쓴다.
      events.push({
        ...base,
        kind: "EVENT",
        time: { startUtc: null, endUtc: null, timeZone: null, allDayStartOn: null, allDayEndOn: null },
      });
      continue;
    }
    const time = eventTime(e.start, e.end, zone);
    if (!time) {
      errors.push({ uid, reason: "일정 시각을 읽지 못했습니다." });
      continue;
    }
    events.push({ ...base, kind: time.kind, time: time.time });
  }
  return { events, errors };
}

function eventTime(
  start: GoogleEventTime | undefined,
  end: GoogleEventTime | undefined,
  calendarZone: string,
): { kind: "EVENT" | "REMINDER"; time: ImportEvent["time"] } | null {
  if (start?.date && isRealDate(start.date)) {
    const endOn = end?.date && isRealDate(end.date) && end.date > start.date ? end.date : addDays(start.date, 1);
    return {
      kind: "EVENT",
      time: {
        startUtc: zonedToUtc(start.date, "00:00", calendarZone),
        endUtc: zonedToUtc(endOn, "00:00", calendarZone),
        timeZone: calendarZone,
        allDayStartOn: start.date,
        allDayEndOn: endOn,
      },
    };
  }
  if (!start?.dateTime) return null;
  const startMs = Date.parse(start.dateTime);
  if (!Number.isFinite(startMs)) return null;
  const startUtc = Math.floor(startMs / 1000);
  const endMs = end?.dateTime ? Date.parse(end.dateTime) : Number.NaN;
  const zone = start.timeZone && isTimeZone(start.timeZone) ? start.timeZone : calendarZone;
  if (!Number.isFinite(endMs) || endMs <= startMs) {
    return {
      kind: "REMINDER",
      time: { startUtc, endUtc: startUtc + POINT_SECONDS, timeZone: zone, allDayStartOn: null, allDayEndOn: null },
    };
  }
  return {
    kind: "EVENT",
    time: { startUtc, endUtc: Math.floor(endMs / 1000), timeZone: zone, allDayStartOn: null, allDayEndOn: null },
  };
}
