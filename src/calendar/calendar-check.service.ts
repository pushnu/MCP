import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { CounterService } from "../core/counter.service.js";
import { Db } from "../core/db.js";
import { CandidateRepository, type CheckCandidate } from "./candidate.repository.js";
import { formatTimes, toIsoSeconds } from "./candidate.service.js";
import type { LastCheckEnvelope } from "./envelopes.js";
import { EventRepository } from "./event.repository.js";
import type { CandidateConflict, CheckResponse } from "./responses.js";

export type Verdict = LastCheckEnvelope["verdict"];
export type DuplicateReason = "SAME_EXTERNAL_UID" | "SAME_SOURCE_AND_TIME" | "ALREADY_REGISTERED";

export interface CheckResult {
  verdict: Verdict;
  duplicates: { eventId: string | null; candidateId: string | null; reason: DuplicateReason }[];
  conflicts: CandidateConflict[];
}

/**
 * G-06 일정 충돌·중복 검사. E-01(승인 요약)과 H-01(등록 직전 재검사)도 evaluate를 쓴다.
 * - 중복: 같은 출처 항목에 연결된 일정, 이미 등록된 후보, 같은 출처의 같은 종류·시각. 제목은 비교하지 않는다.
 * - 충돌: 양쪽이 모두 EVENT이고 시간이 겹칠 때. 마감·알림은 시각 한 점이라 충돌로 보지 않는다.
 */
@Injectable()
export class CalendarCheckService {
  constructor(
    @Inject(CandidateRepository) private readonly candidates: CandidateRepository,
    @Inject(EventRepository) private readonly events: EventRepository,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CounterService) private readonly counters: CounterService,
  ) {}

  /** G-06: 요청한 후보를 서로와 로컬 일정에 대해 검사하고 결과를 lastCheck에 저장한다. */
  check(candidateIds: string[]): CheckResponse {
    const uuids = candidateIds.map((id) => fromApiId("CND", id));
    return this.db.tx(() => {
      const byUuid = new Map(this.candidates.findForCheck(uuids).map((c) => [c.publicId, c]));
      if (byUuid.size !== uuids.length) throw new ApiError(404, "NOT_FOUND", "일정 후보를 찾을 수 없습니다.");
      const records = uuids.map((u) => byUuid.get(u)!);
      const now = this.clock.now();
      const calendarRevision = this.counters.get("calendar");
      const results = records.map((c) => {
        const result = this.evaluate(
          c,
          records.filter((o) => o.id !== c.id),
        );
        this.candidates.saveLastCheck(c.id, c.publicId, c.revision, {
          verdict: result.verdict,
          checkedAt: now,
          calendarRevision,
          candidateRevision: c.revision,
          duplicates: result.duplicates,
          conflicts: result.conflicts.map(({ eventId, candidateId, overlapMinutes }) => ({
            eventId,
            candidateId,
            overlapMinutes,
          })),
        });
        return { candidateId: toApiId("CND", c.publicId), candidateRevision: c.revision, ...result };
      });
      return { checkedAt: toIsoSeconds(now), calendarRevision, results };
    });
  }

  /** [start, end)와 겹치는 EVENT 종류 로컬 일정. exclude(DB 행 번호)는 뺀다. H-03처럼 일정 자체를 옮길 때도 쓴다. */
  eventConflicts(start: number, end: number, exclude: number[] = []): CandidateConflict[] {
    return this.events
      .overlappingEvents(start, end)
      .filter((e) => !exclude.includes(e.id))
      .map((e) => {
        const t = formatTimes(e.kind, e.startUtc, e.endUtc, e.timeZone, e.allDayStartOn, e.allDayEndOn);
        return {
          eventId: toApiId("EVT", e.publicId),
          candidateId: null,
          title: e.title,
          start: t.start,
          end: t.end,
          overlapMinutes: overlapMinutes(start, end, e.startUtc, e.endUtc),
        };
      });
  }

  /** 후보의 출처 항목에 이미 연결된 활성 일정 (H-01 ③) */
  linkedEvents(c: CheckCandidate): { id: number; eventId: string }[] {
    return this.events.ofSourceItem(c.sourceItemId).map((e) => ({ id: e.id, eventId: toApiId("EVT", e.publicId) }));
  }

  /** 후보가 그 출처 항목의 최신 버전인지 */
  isLatestVersion(c: CheckCandidate): boolean {
    return this.candidates.isLatestVersion(c.id);
  }

  /** 후보들의 검사용 값. 없는 ID는 빠진다(E-01·H-01이 쓴다). */
  records(candidateIds: string[]): CheckCandidate[] {
    return this.candidates.findForCheck(candidateIds.map((id) => fromApiId("CND", id)));
  }

  /**
   * 한 후보를 로컬 일정과 others(같은 요청·같은 승인의 다른 후보)에 대해 검사한다. 저장하지 않는다.
   * others 가운데 검토 전(pending)이고 CANCEL이 아닌 후보만 비교한다.
   */
  evaluate(c: CheckCandidate, others: CheckCandidate[]): CheckResult {
    const excluded = c.changeType === "CREATE" ? null : c.targetEventId;
    const duplicates: CheckResult["duplicates"] = [];
    const dupEvents = new Set<number>();
    const dupCandidates = new Set<number>();
    const addEvent = (id: number, publicId: string, reason: DuplicateReason) => {
      if (id === excluded || dupEvents.has(id)) return;
      dupEvents.add(id);
      duplicates.push({ eventId: toApiId("EVT", publicId), candidateId: null, reason });
    };

    // ① 같은 출처 항목에 연결된 일정
    for (const e of this.events.ofSourceItem(c.sourceItemId)) {
      addEvent(e.id, e.publicId, c.externalUid !== null ? "SAME_EXTERNAL_UID" : "SAME_SOURCE_AND_TIME");
    }
    // ② 이미 등록된 후보
    if (c.status === "applied" || c.status === "linked_duplicate") {
      duplicates.push({
        eventId: c.resultEventUuid === null ? null : toApiId("EVT", c.resultEventUuid),
        candidateId: null,
        reason: "ALREADY_REGISTERED",
      });
    }
    // ③ 같은 출처의 같은 종류·시각 (일정과 요청 안의 다른 후보)
    const peers = others.filter((o) => o.status === "pending" && o.changeType !== "CANCEL");
    if (c.startUtc !== null && c.endUtc !== null) {
      for (const e of this.events.sameSourceAndTime(c.calendarSourceId, c.kind, c.startUtc, c.endUtc)) {
        addEvent(e.id, e.publicId, "SAME_SOURCE_AND_TIME");
      }
      for (const o of peers) {
        if (sameSourceAndTime(c, o)) {
          dupCandidates.add(o.id);
          duplicates.push({ eventId: null, candidateId: toApiId("CND", o.publicId), reason: "SAME_SOURCE_AND_TIME" });
        }
      }
    }

    // 충돌: 양쪽 모두 EVENT이고 시각이 있을 때만. CANCEL은 검사하지 않는다.
    const conflicts: CandidateConflict[] = [];
    if (c.kind === "EVENT" && c.changeType !== "CANCEL" && c.startUtc !== null && c.endUtc !== null) {
      const [start, end] = [c.startUtc, c.endUtc];
      const skip = [...dupEvents, ...(excluded === null ? [] : [excluded])];
      conflicts.push(...this.eventConflicts(start, end, skip));
      for (const o of peers) {
        if (o.kind !== "EVENT" || o.startUtc === null || o.endUtc === null) continue;
        if (dupCandidates.has(o.id) || sameSourceAndTime(c, o)) continue;
        if (c.changeType === "UPDATE" && o.changeType === "UPDATE" && c.targetEventId === o.targetEventId) continue;
        if (!(start < o.endUtc && end > o.startUtc)) continue;
        const t = formatTimes(o.kind, o.startUtc, o.endUtc, o.timeZone, o.allDayStartOn, o.allDayEndOn);
        conflicts.push({
          eventId: null,
          candidateId: toApiId("CND", o.publicId),
          title: o.title,
          start: t.start,
          end: t.end,
          overlapMinutes: overlapMinutes(start, end, o.startUtc, o.endUtc),
        });
      }
    }

    const needsConfirmation = c.confirmationReasons.length > 0 || c.startUtc === null;
    const verdict: Verdict =
      duplicates.length > 0
        ? "DUPLICATE"
        : needsConfirmation
          ? "NEEDS_CONFIRMATION"
          : conflicts.length > 0
            ? "CONFLICT"
            : "OK";
    return { verdict, duplicates, conflicts };
  }
}

const sameSourceAndTime = (a: CheckCandidate, b: CheckCandidate): boolean =>
  a.calendarSourceId === b.calendarSourceId &&
  a.kind === b.kind &&
  a.startUtc !== null &&
  a.startUtc === b.startUtc &&
  a.endUtc === b.endUtc;

/** 겹치는 시간(분). 1분보다 짧게 겹쳐도 1분으로 센다. */
const overlapMinutes = (aStart: number, aEnd: number, bStart: number, bEnd: number): number =>
  Math.ceil((Math.min(aEnd, bEnd) - Math.max(aStart, bStart)) / 60);
