import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { CounterService } from "../core/counter.service.js";
import { formatTimes, toIsoSeconds } from "./candidate.service.js";
import type { CandidateKind } from "./dto/find-candidates.query.js";
import type { FindEventsQuery } from "./dto/find-events.query.js";
import { EventRepository, type EventListRow } from "./event.repository.js";
import type { EventItemResponse, EventListResponse } from "./responses.js";

/** 조회 기간의 최대 길이 (366일) */
const MAX_RANGE_SECONDS = 366 * 24 * 3600;
/** keyword 검색 때 한 번에 읽어 여는 행 수 */
const KEYWORD_BATCH = 100;

@Injectable()
export class EventService {
  constructor(
    @Inject(EventRepository) private readonly repo: EventRepository,
    @Inject(CounterService) private readonly counters: CounterService,
  ) {}

  /** 지우지 않은 일정 하나(E-01·H-03·H-04). 없거나 지웠으면 null. ID 형식이 다르면 404 */
  active(eventId: string): EventListRow | null {
    return this.repo.findActive(fromApiId("EVT", eventId));
  }

  /** H-02 로컬 일정 조회. 기간과 겹치는 일정을 시작 시각 순으로 준다. MCP list_calendar_events도 이 함수를 부른다. */
  find(q: FindEventsQuery): EventListResponse {
    const from = Date.parse(q.start) / 1000;
    const to = Date.parse(q.end) / 1000;
    if (!(to > from)) throw invalid("조회 종료 시각은 시작 시각보다 늦어야 합니다.");
    if (to - from > MAX_RANGE_SECONDS) throw invalid("조회 기간은 최대 1년입니다.");

    const cursorFilter = { start: from, end: to, kind: q.kind ?? null, keyword: q.keyword ?? null };
    const after =
      q.cursor === undefined ? null : (decodeCursor(q.cursor, cursorFilter, ["number", "number"]) as [number, number]);
    const filter = { from, to, kind: q.kind };

    let rows: EventListRow[];
    if (!q.keyword) {
      rows = this.repo.findPage(filter, after, q.limit + 1);
    } else {
      // 제목은 암호화되어 SQL로 찾을 수 없다. limit+1개가 찰 때까지 묶음으로 읽어 연다.
      const needle = fold(q.keyword);
      rows = [];
      let pos = after;
      for (;;) {
        const batch = this.repo.findPage(filter, pos, KEYWORD_BATCH);
        for (const r of batch) if (rows.length <= q.limit && fold(r.envelope.title).includes(needle)) rows.push(r);
        if (rows.length > q.limit || batch.length < KEYWORD_BATCH) break;
        const last = batch[batch.length - 1]!;
        pos = [last.startUtc, last.id];
      }
    }

    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => toEventItem(r)),
      calendarRevision: this.counters.get("calendar"),
      nextCursor: rows.length > q.limit && last ? encodeCursor([last.startUtc, last.id], cursorFilter) : null,
    };
  }
}

export function toEventItem(r: EventListRow): EventItemResponse {
  const { start, end, allDay } = formatTimes(r.kind, r.startUtc, r.endUtc, r.timeZone, r.allDayStartOn, r.allDayEndOn);
  return {
    eventId: toApiId("EVT", r.publicId),
    revision: r.revision,
    kind: r.kind as CandidateKind,
    title: r.envelope.title,
    start: start!,
    end,
    allDay,
    timeZone: r.timeZone,
    location: r.envelope.location,
    description: r.envelope.description,
    origin:
      r.originCandidateUuid === null
        ? { type: "MANUAL", candidateId: null, sourceId: null, externalUid: null }
        : {
            type: "CANDIDATE",
            candidateId: toApiId("CND", r.originCandidateUuid),
            sourceId: r.originSourceUuid === null ? null : toApiId("SRC", r.originSourceUuid),
            externalUid: r.originExternalUid,
          },
    createdAt: toIsoSeconds(r.createdAt),
    updatedAt: toIsoSeconds(r.updatedAt),
  };
}

const invalid = (message: string) => new ApiError(400, "VALIDATION_ERROR", message);
const fold = (s: string): string => s.normalize("NFC").toLowerCase();
