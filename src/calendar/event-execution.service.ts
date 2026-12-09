import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { CalendarCreateScope } from "../approval/approval-scope.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { CounterService } from "../core/counter.service.js";
import { ExecutionService, type ExecutionOutcome } from "../core/execution.service.js";
import { CalendarCheckService } from "./calendar-check.service.js";
import { CandidateRepository, type CheckCandidate } from "./candidate.repository.js";
import { EventRepository } from "./event.repository.js";
import type { CreateEventResult, CreateEventsResponse } from "./responses.js";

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
      if (e instanceof ApiError && e.getStatus() !== 404) {
        this.audit.write({
          actor: "USER",
          channel: "HTTP",
          action: "EVENT_CREATED",
          result: e.getStatus() === 409 ? "FAILED" : "BLOCKED",
          reasonCode: e.code,
          approvalId,
          operationId: cmd.operationId,
        });
      }
      throw e;
    }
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

/** 받침이 있으면 "과", 없으면 "와". 한글이 아니면 "과(와)" */
function withAnd(word: string): string {
  const code = word.charCodeAt(word.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return `${word}과(와)`;
  return `${word}${(code - 0xac00) % 28 === 0 ? "와" : "과"}`;
}
