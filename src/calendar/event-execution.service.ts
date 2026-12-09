import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ApprovalInvalidator } from "../approval/approval-invalidator.js";
import type { CalendarCreateScope, CalendarDeleteScope, CalendarUpdateScope } from "../approval/approval-scope.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { CounterService } from "../core/counter.service.js";
import { ExecutionService, type ExecutionOutcome } from "../core/execution.service.js";
import { CalendarCheckService } from "./calendar-check.service.js";
import { CandidateRepository, type CheckCandidate } from "./candidate.repository.js";
import { toIsoSeconds } from "./candidate.service.js";
import { EventRepository, type EventListRow } from "./event.repository.js";
import { toEventItem } from "./event.service.js";
import type {
  CreateEventResult,
  CreateEventsResponse,
  DeleteEventResponse,
  EventField,
  EventItemResponse,
  UpdateEventResponse,
} from "./responses.js";
import { toDbTime } from "./time.js";

/** 성공으로 세는 결과(③의 연결도 성공이다). 하나도 없으면 전부 되돌린다. */
const SUCCESS = new Set<CreateEventResult["status"]>(["CREATED", "ALREADY_REGISTERED"]);

/**
 * 승인된 일정 변경의 실행(H-01, 이어서 H-03·H-04). 모두 ExecutionService.execute를 거친다.
 * MCP 도구 execute_calendar_change도 이 Service를 부른다.
 */
@Injectable()
export class EventExecutionService {
  constructor(
    @Inject(ExecutionService) private readonly execution: ExecutionService,
    @Inject(CalendarCheckService) private readonly checks: CalendarCheckService,
    @Inject(CandidateRepository) private readonly candidates: CandidateRepository,
    @Inject(EventRepository) private readonly events: EventRepository,
    @Inject(CounterService) private readonly counters: CounterService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ApprovalInvalidator) private readonly invalidator: ApprovalInvalidator,
  ) {}

  /**
   * H-01 승인된 일정 등록. 후보마다 차례로 판정하고 등록한다(한 트랜잭션).
   * 하나도 등록·연결하지 못하면 예외로 전부 되돌려 같은 승인으로 다시 시도할 수 있게 한다.
   */
  createFromApproval(cmd: { approvalId: string; operationId: string }): ExecutionOutcome<
    CreateEventsResponse & {
      alreadyProcessed: boolean;
    }
  > {
    const approvalId = toApiId("APR", fromApiId("APR", cmd.approvalId));
    try {
      return this.execution.execute<CalendarCreateScope & { targetId?: string }, CreateEventsResponse>(
        { approvalId: fromApiId("APR", cmd.approvalId), operationId: cmd.operationId, actionType: "CALENDAR_CREATE" },
        {
          verify: () => {},
          run: (scope) => this.runCreate(approvalId, cmd.operationId, scope),
        },
      );
    } catch (e) {
      this.auditFailure("EVENT_CREATED", e, approvalId, cmd.operationId);
      throw e;
    }
  }

  /**
   * H-03 승인된 일정 수정. 바꿀 값은 승인에 고정한 scope.after만 쓴다.
   * verify: 일정·후보 버전 확인. run: 이력 저장 → revision+1로 갱신 → 충돌 재검사 → 후보 반영 → 다른 승인 무효화
   */
  updateFromApproval(
    eventId: string,
    cmd: { approvalId: string; operationId: string },
  ): ExecutionOutcome<UpdateEventResponse & { alreadyProcessed: boolean }> {
    const approvalId = toApiId("APR", fromApiId("APR", cmd.approvalId));
    const targetId = toApiId("EVT", fromApiId("EVT", eventId));
    try {
      return this.execution.execute<CalendarUpdateScope, UpdateEventResponse>(
        {
          approvalId: fromApiId("APR", cmd.approvalId),
          operationId: cmd.operationId,
          actionType: "CALENDAR_UPDATE",
          targetId,
        },
        {
          verify: (scope) => {
            this.verifyTarget(scope, "UPDATE");
          },
          run: (scope) => this.runUpdate(approvalId, cmd.operationId, scope),
        },
      );
    } catch (e) {
      this.auditFailure("EVENT_UPDATED", e, approvalId, cmd.operationId, targetId);
      throw e;
    }
  }

  /**
   * H-04 승인된 일정 삭제(소프트 삭제). verify는 H-03과 같다(후보는 CANCEL).
   * run: 이력 저장 → deleted_at·revision+1 → 출처 항목 연결 끊기 → 취소 후보 반영 → 다른 승인 무효화
   */
  deleteFromApproval(
    eventId: string,
    cmd: { approvalId: string; operationId: string },
  ): ExecutionOutcome<DeleteEventResponse & { alreadyProcessed: boolean }> {
    const approvalId = toApiId("APR", fromApiId("APR", cmd.approvalId));
    const targetId = toApiId("EVT", fromApiId("EVT", eventId));
    try {
      return this.execution.execute<CalendarDeleteScope, DeleteEventResponse>(
        {
          approvalId: fromApiId("APR", cmd.approvalId),
          operationId: cmd.operationId,
          actionType: "CALENDAR_DELETE",
          targetId,
        },
        {
          verify: (scope) => {
            this.verifyTarget(scope, "CANCEL");
          },
          run: (scope) => this.runDelete(approvalId, cmd.operationId, scope),
        },
      );
    } catch (e) {
      this.auditFailure("EVENT_DELETED", e, approvalId, cmd.operationId, targetId);
      throw e;
    }
  }

  private runDelete(
    approvalId: string,
    operationId: string,
    scope: CalendarDeleteScope,
  ): ExecutionOutcome<DeleteEventResponse> {
    const { event, candidate } = this.verifyTarget(scope, "CANCEL");
    const now = this.clock.now();
    this.events.saveRevision(event, candidate?.id ?? null, now);
    if (!this.events.softDelete(event, now)) throw staleRevision();
    if (candidate) {
      this.candidates.markRegistered(candidate, "applied", event.id, now);
      this.invalidator.invalidate("CANDIDATE", scope.fromCandidateId!, "CANDIDATE_CHANGED", approvalId);
    }
    this.events.unlinkSourceItems(event.id);
    this.invalidator.invalidate("EVENT", scope.eventId, "EVENT_CHANGED", approvalId);
    const calendarRevision = this.counters.bump("calendar");
    this.audit.write({
      actor: "USER",
      channel: "HTTP",
      action: "EVENT_DELETED",
      result: "SUCCEEDED",
      approvalId,
      operationId,
      targetType: "EVENT",
      targetId: scope.eventId,
    });
    return {
      status: 200,
      body: {
        eventId: scope.eventId,
        deleted: true,
        fromCandidateId: candidate ? scope.fromCandidateId : null,
        calendarRevision,
      },
    };
  }

  /** 일정이 그대로이고, 후보에서 왔으면 후보도 승인 때 그대로인지 확인한다. 반영할 후보를 돌려준다. */
  private verifyTarget(
    scope: Pick<CalendarUpdateScope, "eventId" | "eventRevision" | "fromCandidateId" | "candidateRevision">,
    changeType: "UPDATE" | "CANCEL",
  ): { event: EventListRow; candidate: CheckCandidate | null } {
    const event = this.events.findActive(fromApiId("EVT", scope.eventId));
    if (!event) throw new ApiError(404, "NOT_FOUND", "일정을 찾을 수 없습니다.");
    if (event.revision !== scope.eventRevision) throw staleRevision();
    if (scope.fromCandidateId === null) return { event, candidate: null };
    const c = this.checks.records([scope.fromCandidateId])[0];
    if (
      !c ||
      c.status !== "pending" ||
      c.changeType !== changeType ||
      c.revision !== scope.candidateRevision ||
      c.targetEventId !== event.id ||
      !this.checks.isLatestVersion(c)
    ) {
      throw staleRevision();
    }
    return { event, candidate: c };
  }

  private runUpdate(
    approvalId: string,
    operationId: string,
    scope: CalendarUpdateScope,
  ): ExecutionOutcome<UpdateEventResponse> {
    const { event, candidate } = this.verifyTarget(scope, "UPDATE");
    const now = this.clock.now();
    const a = scope.after;
    const time = toDbTime({ kind: a.kind, allDay: a.allDay, start: a.start, end: a.end, timeZone: a.timeZone });
    if (time.startUtc === null || time.endUtc === null || time.timeZone === null) throw staleRevision();

    this.events.saveRevision(event, candidate?.id ?? null, now);
    const updated = this.events.update({
      id: event.id,
      publicId: event.publicId,
      revision: event.revision,
      kind: a.kind,
      envelope: { title: a.title, location: a.location, description: a.description },
      time,
      now,
    });
    if (!updated) throw staleRevision();

    const conflicts = a.kind === "EVENT" ? this.checks.eventConflicts(time.startUtc, time.endUtc, [event.id]) : [];
    if (conflicts.length > 0 && !scope.allowConflict) {
      throw new ApiError(409, "CALENDAR_CONFLICT", "바꾼 시간이 다른 일정과 겹쳐 반영하지 않았습니다.");
    }
    if (candidate) {
      this.candidates.markRegistered(candidate, "applied", event.id, now);
      this.invalidator.invalidate("CANDIDATE", scope.fromCandidateId!, "CANDIDATE_CHANGED", approvalId);
    }
    this.invalidator.invalidate("EVENT", scope.eventId, "EVENT_CHANGED", approvalId);
    const calendarRevision = this.counters.bump("calendar");

    const after = this.events.findActive(event.publicId)!;
    const diff = changedValues(toEventItem(event), toEventItem(after));
    this.audit.write({
      actor: "USER",
      channel: "HTTP",
      action: "EVENT_UPDATED",
      result: "SUCCEEDED",
      approvalId,
      operationId,
      targetType: "EVENT",
      targetId: scope.eventId,
    });
    return {
      status: 200,
      body: {
        eventId: scope.eventId,
        revision: after.revision,
        ...diff,
        conflicts,
        fromCandidateId: candidate ? scope.fromCandidateId : null,
        calendarRevision,
        updatedAt: toIsoSeconds(now),
      },
    };
  }

  /** 실패·차단을 트랜잭션 밖에서 남긴다. 404는 남기지 않는다. */
  private auditFailure(
    action: "EVENT_CREATED" | "EVENT_UPDATED" | "EVENT_DELETED",
    e: unknown,
    approvalId: string,
    operationId: string,
    targetId?: string,
  ): void {
    if (!(e instanceof ApiError) || e.getStatus() === 404) return;
    this.audit.write({
      actor: "USER",
      channel: "HTTP",
      action,
      result: e.getStatus() === 409 ? "FAILED" : "BLOCKED",
      reasonCode: e.code,
      approvalId,
      operationId,
      ...(targetId === undefined ? {} : { targetType: "EVENT" as const, targetId }),
    });
  }

  private runCreate(
    approvalId: string,
    operationId: string,
    scope: CalendarCreateScope,
  ): ExecutionOutcome<CreateEventsResponse> {
    const now = this.clock.now();
    const results: CreateEventResult[] = [];
    let linked = 0;
    for (const ref of scope.candidates) {
      const c = this.checks.records([ref.candidateId])[0];
      const result = this.judge(ref, c, now, approvalId, operationId);
      if (result.status === "SKIPPED_DUPLICATE" && result.linked) linked++;
      results.push(result.result);
    }
    const created = results.filter((r) => r.status === "CREATED").length;
    const succeeded = results.filter((r) => SUCCESS.has(r.status)).length + linked;
    if (succeeded === 0) {
      const has = (s: CreateEventResult["status"]) => results.some((r) => r.status === s);
      const [code, message] = has("BLOCKED_STALE")
        ? ["STALE_APPROVAL", "승인 이후 후보가 바뀌어 등록하지 않았습니다. 다시 승인해 주세요."]
        : has("BLOCKED_CONFLICT")
          ? ["CALENDAR_CONFLICT", "다른 일정과 시간이 겹쳐 등록하지 않았습니다."]
          : ["DUPLICATE_EVENT", "이미 있는 일정과 중복이라 등록하지 않았습니다."];
      throw new ApiError(409, code, message, { results });
    }
    const calendarRevision = created + linked > 0 ? this.counters.bump("calendar") : this.counters.get("calendar");
    return {
      status: results.every((r) => r.status === "CREATED") ? 201 : 207,
      body: { approvalId, results, createdCount: created, calendarRevision },
    };
  }

  /** 후보 하나의 판정: ① 이미 등록 ② 바뀜 ③ 같은 출처 항목 연결 ④ 근사 중복 ⑤ 충돌 ⑥ 등록 */
  private judge(
    ref: CalendarCreateScope["candidates"][number],
    c: CheckCandidate | undefined,
    now: number,
    approvalId: string,
    operationId: string,
  ): { status: CreateEventResult["status"]; linked: boolean; result: CreateEventResult } {
    const out = (
      status: CreateEventResult["status"],
      eventId: string | null,
      reason: string | null,
      extra: { linked?: boolean; acknowledged?: boolean } = {},
    ) => ({
      status,
      linked: extra.linked ?? false,
      result: {
        candidateId: ref.candidateId,
        status,
        eventId,
        conflictAcknowledged: extra.acknowledged ?? false,
        reason,
      },
    });

    if (c && (c.status === "applied" || c.status === "linked_duplicate")) {
      return out(
        "ALREADY_REGISTERED",
        c.resultEventUuid === null ? null : toApiId("EVT", c.resultEventUuid),
        "이미 등록된 후보입니다.",
      );
    }
    if (
      !c ||
      c.status !== "pending" ||
      c.changeType !== "CREATE" ||
      c.revision !== ref.revision ||
      c.startUtc === null ||
      !this.checks.isLatestVersion(c)
    ) {
      return out("BLOCKED_STALE", null, "승인 이후 후보가 바뀌었습니다.");
    }
    const linkedEvent = this.checks.linkedEvents(c)[0];
    if (linkedEvent) {
      this.candidates.markRegistered(c, "linked_duplicate", linkedEvent.id, now);
      return out("SKIPPED_DUPLICATE", linkedEvent.eventId, "같은 출처 항목이 이미 일정에 연결되어 있어 연결했습니다.", {
        linked: true,
      });
    }
    const check = this.checks.evaluate(c, []);
    const duplicate = check.duplicates[0];
    if (duplicate) {
      return out("SKIPPED_DUPLICATE", duplicate.eventId, "같은 출처·같은 시간의 일정이 이미 있습니다.");
    }
    if (check.conflicts.length > 0 && !ref.allowConflict) {
      const reason = check.conflicts
        .map((x) => `${x.eventId ?? x.candidateId} ${withAnd(x.title)} ${x.overlapMinutes}분 겹침`)
        .join(", ");
      return out("BLOCKED_CONFLICT", null, reason);
    }

    const publicId = randomUUID();
    const eventRowId = this.events.insert({
      publicId,
      kind: c.kind,
      envelope: { title: c.title, location: c.location, description: c.description },
      time: {
        startUtc: c.startUtc,
        endUtc: c.endUtc,
        timeZone: c.timeZone,
        allDayStartOn: c.allDayStartOn,
        allDayEndOn: c.allDayEndOn,
      },
      originCandidateRowId: c.id,
      now,
    });
    this.candidates.markRegistered(c, "applied", eventRowId, now);
    const eventId = toApiId("EVT", publicId);
    this.audit.write({
      actor: "USER",
      channel: "HTTP",
      action: "EVENT_CREATED",
      result: "SUCCEEDED",
      approvalId,
      operationId,
      targetType: "EVENT",
      targetId: eventId,
    });
    return out("CREATED", eventId, null, { acknowledged: check.conflicts.length > 0 });
  }
}

const EVENT_FIELDS: EventField[] = ["title", "kind", "start", "end", "allDay", "timeZone", "location", "description"];

const staleRevision = () =>
  new ApiError(409, "STALE_REVISION", "승인 이후 일정이 바뀌었습니다. 변경 내용을 다시 확인해 주세요.");

/** 바뀐 필드와 그 필드의 전후 값 */
function changedValues(
  before: EventItemResponse,
  after: EventItemResponse,
): Pick<UpdateEventResponse, "changedFields" | "before" | "after"> {
  const changedFields = EVENT_FIELDS.filter((f) => before[f] !== after[f]);
  const pick = (v: EventItemResponse) => Object.fromEntries(changedFields.map((f) => [f, v[f]]));
  return { changedFields, before: pick(before), after: pick(after) };
}

/** 받침이 있으면 "과", 없으면 "와". 한글이 아니면 "과(와)" */
function withAnd(word: string): string {
  const code = word.charCodeAt(word.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return `${word}과(와)`;
  return `${word}${(code - 0xac00) % 28 === 0 ? "와" : "과"}`;
}
