import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { CandidateRepository, DB_STATUS, type CandidateRow } from "./candidate.repository.js";
import type { CandidateKind, CandidateStatus, FindCandidatesQuery } from "./dto/find-candidates.query.js";
import type {
  CandidateDetailResponse,
  CandidateItemResponse,
  CandidateListResponse,
  CandidateOrigin,
} from "./responses.js";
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

  /** G-04 일정 후보 상세. diff와 충돌 제목은 저장하지 않고 지금 값으로 계산한다. */
  get(candidateId: string): CandidateDetailResponse {
    const r = this.repo.findOne(fromApiId("CND", candidateId));
    if (!r) throw new ApiError(404, "NOT_FOUND", "일정 후보를 찾을 수 없습니다.");
    const item = toItem(r);
    const { lastCheck: _summary, createdAt, ...rest } = item;
    return {
      ...rest,
      description: r.envelope.description,
      evidence: r.envelope.evidence,
      externalUid: r.envelope.externalUid,
      diff: this.diff(r, item),
      lastCheck: this.lastCheckDetail(r),
      history: this.repo.history(r.publicId).map((h) => ({ ...h, changedAt: toIsoSeconds(h.changedAt) })),
      createdAt,
    };
  }

  /** UPDATE 후보: 대상 일정의 현재 값과 다른 필드만. 대상이 지워졌으면 null */
  private diff(r: CandidateRow, item: CandidateItemResponse): CandidateDetailResponse["diff"] {
    if (r.changeType !== "UPDATE" || r.targetEventUuid === null) return null;
    const target = this.repo.activeEvents([r.targetEventUuid])[0];
    if (!target) return null;
    const times = formatTimes(
      target.kind,
      target.startUtc,
      target.endUtc,
      target.timeZone,
      target.allDayStartOn,
      target.allDayEndOn,
    );
    const before: Record<DiffField, string | boolean | null> = {
      title: target.envelope.title,
      start: times.start,
      end: times.end,
      allDay: times.allDay,
      timeZone: target.timeZone,
      location: target.envelope.location,
      description: target.envelope.description,
    };
    const after: Record<DiffField, string | boolean | null> = {
      title: item.title,
      start: item.start,
      end: item.end,
      allDay: item.allDay,
      timeZone: item.timeZone,
      location: item.location,
      description: r.envelope.description,
    };
    return DIFF_FIELDS.filter((f) => before[f] !== after[f]).map((field) => ({
      field,
      before: before[field],
      after: after[field],
    }));
  }

  /** 마지막 검사 결과. 충돌 상대의 제목·시각은 지금 값이고, 지워진 일정·검토가 끝난 후보는 뺀다. */
  private lastCheckDetail(r: CandidateRow): CandidateDetailResponse["lastCheck"] {
    const check = r.lastCheck;
    if (!check) return null;
    const uuid = (id: string | null, prefix: string) => (id === null ? null : id.slice(prefix.length + 1));
    const events = new Map(
      this.repo
        .activeEvents(check.conflicts.flatMap((c) => uuid(c.eventId, "EVT") ?? []))
        .map((e) => [toApiId("EVT", e.publicId), e]),
    );
    const candidates = new Map(
      this.repo
        .findPending(check.conflicts.flatMap((c) => uuid(c.candidateId, "CND") ?? []))
        .map((c) => [toApiId("CND", c.publicId), c]),
    );
    const conflicts = check.conflicts.flatMap((c) => {
      if (c.eventId !== null) {
        const e = events.get(c.eventId);
        if (!e) return [];
        const t = formatTimes(e.kind, e.startUtc, e.endUtc, e.timeZone, e.allDayStartOn, e.allDayEndOn);
        return [{ ...c, title: e.envelope.title, start: t.start, end: t.end }];
      }
      const other = c.candidateId === null ? undefined : candidates.get(c.candidateId);
      if (!other) return [];
      const t = toItem(other);
      return [{ ...c, title: t.title, start: t.start, end: t.end }];
    });
    return {
      verdict: check.verdict,
      checkedAt: toIsoSeconds(check.checkedAt),
      duplicates: check.duplicates,
      conflicts: conflicts.map(({ eventId, candidateId, title, start, end, overlapMinutes }) => ({
        eventId,
        candidateId,
        title,
        start,
        end,
        overlapMinutes,
      })),
    };
  }
}

/** 후보 한 행 → 목록 항목 (상세 G-04도 이 모양을 바탕으로 한다) */
export function toItem(r: CandidateRow): CandidateItemResponse {
  const { start, end, allDay } = formatTimes(r.kind, r.startUtc, r.endUtc, r.timeZone, r.allDayStartOn, r.allDayEndOn);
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

const DIFF_FIELDS = ["title", "start", "end", "allDay", "timeZone", "location", "description"] as const;
type DiffField = (typeof DIFF_FIELDS)[number];

/**
 * 시각 표시: 종일은 날짜 형식(끝은 DB처럼 포함하지 않는 다음 날), 그 밖은 시간대의 ISO 8601.
 * DEADLINE·REMINDER의 end는 null. 시간이 없으면 둘 다 null.
 */
export function formatTimes(
  kind: string,
  startUtc: number | null,
  endUtc: number | null,
  timeZone: string | null,
  allDayStartOn: string | null,
  allDayEndOn: string | null,
): { start: string | null; end: string | null; allDay: boolean } {
  const point = POINT_KINDS.has(kind);
  if (allDayStartOn !== null) return { start: allDayStartOn, end: point ? null : allDayEndOn, allDay: true };
  if (startUtc === null || endUtc === null || timeZone === null) return { start: null, end: null, allDay: false };
  return {
    start: toZonedIso(startUtc, timeZone),
    end: point ? null : toZonedIso(endUtc, timeZone),
    allDay: false,
  };
}
