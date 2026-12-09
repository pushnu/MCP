import { Inject, Injectable } from "@nestjs/common";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { toApiId } from "../common/ids.js";
import { CandidateRepository, DB_STATUS, type CandidateRow } from "./candidate.repository.js";
import type { CandidateKind, CandidateStatus, FindCandidatesQuery } from "./dto/find-candidates.query.js";
import type { CandidateItemResponse, CandidateListResponse, CandidateOrigin } from "./responses.js";
import { toZonedIso } from "./time.js";

/** 시각 한 점인 종류. 저장은 [t, t+60초)지만 API의 end는 null이다. */
export const POINT_KINDS = new Set(["DEADLINE", "REMINDER"]);

const API_STATUS: Record<string, CandidateStatus> = {
  pending: "PENDING_REVIEW",
  dismissed: "EXCLUDED",
  applied: "REGISTERED",
  linked_duplicate: "REGISTERED",
};

export const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
const toSeconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

/** API ID(접두사_UUID) → UUID. 형식이 다르면 어떤 행과도 맞지 않는 값 */
const uuidOf = (prefix: string, id: string | undefined): string | undefined =>
  id === undefined ? undefined : id.startsWith(`${prefix}_`) ? id.slice(prefix.length + 1) : "";

@Injectable()
export class CandidateService {
  constructor(@Inject(CandidateRepository) private readonly repo: CandidateRepository) {}

  /** G-03 일정 후보 목록. MCP list_event_candidates도 이 함수를 부른다. 최신순(created_at, id 내림차순) */
  find(q: FindCandidatesQuery): CandidateListResponse {
    const statuses = q.status ?? ["PENDING_REVIEW"];
    const cursorFilter = {
      status: [...statuses].sort(),
      analysisId: q.analysisId ?? null,
      sourceId: q.sourceId ?? null,
      importId: q.importId ?? null,
      kind: q.kind ?? null,
      from: q.from ?? null,
      to: q.to ?? null,
      needsConfirmation: q.needsConfirmation ?? null,
    };
    const after =
      q.cursor === undefined ? null : (decodeCursor(q.cursor, cursorFilter, ["number", "number"]) as [number, number]);
    const rows = this.repo.list(
      {
        dbStatuses: statuses.flatMap((s) => DB_STATUS[s] ?? []),
        analysisUuid: uuidOf("ANL", q.analysisId),
        sourceUuid: uuidOf("SRC", q.sourceId),
        importUuid: uuidOf("IMP", q.importId),
        kind: q.kind,
        from: q.from === undefined ? undefined : toSeconds(q.from),
        to: q.to === undefined ? undefined : toSeconds(q.to),
        needsConfirmation: q.needsConfirmation,
      },
      after,
      q.limit + 1,
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => toItem(r)),
      nextCursor: rows.length > q.limit && last ? encodeCursor([last.createdAt, last.id], cursorFilter) : null,
    };
  }
}

/** 후보 한 행 → 목록 항목 (상세 G-04도 이 모양을 바탕으로 한다) */
export function toItem(r: CandidateRow): CandidateItemResponse {
  const allDay = r.allDayStartOn !== null;
  const point = POINT_KINDS.has(r.kind);
  let start: string | null = null;
  let end: string | null = null;
  if (allDay) {
    // 종일은 날짜 형식. 끝 날짜는 DB처럼 다음 날(포함하지 않음)이다.
    start = r.allDayStartOn;
    end = point ? null : r.allDayEndOn;
  } else if (r.startUtc !== null && r.endUtc !== null && r.timeZone !== null) {
    start = toZonedIso(r.startUtc, r.timeZone);
    end = point ? null : toZonedIso(r.endUtc, r.timeZone);
  }
  return {
    candidateId: toApiId("CND", r.publicId),
    revision: r.revision,
    kind: r.kind as CandidateKind,
    changeType: r.changeType,
    title: r.envelope.title,
    start,
    end,
    allDay,
    timeZone: r.timeZone,
    location: r.envelope.location,
    status: API_STATUS[r.status] ?? "PENDING_REVIEW",
    needsConfirmation: r.confirmationReasons.length > 0,
    confirmationReasons: r.confirmationReasons,
    origin: originOf(r),
    relatedEventId: r.targetEventUuid === null ? null : toApiId("EVT", r.targetEventUuid),
    registeredEventId: r.resultEventUuid === null ? null : toApiId("EVT", r.resultEventUuid),
    lastCheck:
      r.lastCheck === null ? null : { verdict: r.lastCheck.verdict, checkedAt: toIsoSeconds(r.lastCheck.checkedAt) },
    createdAt: toIsoSeconds(r.createdAt),
  };
}

function originOf(r: CandidateRow): CandidateOrigin {
  const sourceId = r.sourceUuid === null ? null : toApiId("SRC", r.sourceUuid);
  if (r.importUuid !== null) {
    return {
      type: r.importOrigin === "GOOGLE_CALENDAR" ? "GOOGLE_CALENDAR" : "ICS",
      sourceId,
      analysisId: null,
      importId: toApiId("IMP", r.importUuid),
    };
  }
  return {
    type: "ANALYSIS",
    sourceId,
    analysisId: r.analysisUuid === null ? null : toApiId("ANL", r.analysisUuid),
    importId: null,
  };
}
