import { Inject, Injectable } from "@nestjs/common";
import { AnalysisService } from "../analysis/analysis.service.js";
import { CalendarCheckService, type CheckResult } from "../calendar/calendar-check.service.js";
import type { CheckCandidate } from "../calendar/candidate.repository.js";
import { formatTimes } from "../calendar/candidate.service.js";
import type { EventListRow } from "../calendar/event.repository.js";
import { EventService } from "../calendar/event.service.js";
import { toDbTime } from "../calendar/time.js";
import { ApiError } from "../common/api-error.js";
import { validateInto } from "../common/validators.js";
import { CounterService } from "../core/counter.service.js";
import { TemplateService } from "../document/template.service.js";
import { DocumentVaultService } from "../document-vault/document-vault.service.js";
import { ProfileService } from "../profile/profile.service.js";
import type {
  ApprovalScope,
  ApprovalSummary,
  CalendarChange,
  CalendarUpdateScope,
  EventValues,
  ResourceRef,
} from "./approval-scope.js";
import {
  CalendarCreateTarget,
  CalendarDeleteTarget,
  CalendarUpdateTarget,
  DocumentDraftTarget,
  TARGET_BY_ACTION,
  type CreateApprovalDto,
  type EventChangesDto,
} from "./dto/create-approval.dto.js";

export interface BuiltScope {
  scope: ApprovalScope;
  summary: ApprovalSummary;
  resources: ResourceRef[];
  /** analyses.id (analysisId를 보냈을 때) */
  analysisRowId: number | null;
  /** 감사 기록용: 대상 종류·ID와 개인정보 항목 코드 */
  audit: { targetType?: string; targetId?: string; usedFields: string[] };
}

const NO_TRANSFER = "없음";
const CALENDAR_OUTPUT = "로컬 캘린더";
const DRAFT_OUTPUT = "보관함 안 초안 (암호화)";

/**
 * 승인 범위 만들기. 화면이 보낸 제목·설명은 쓰지 않고, 저장된 자료를 직접 읽어 현재 버전을 고정한다.
 * Db.tx 안에서 부른다(읽은 버전과 저장하는 승인이 어긋나지 않게).
 */
@Injectable()
export class ScopeBuilder {
  constructor(
    @Inject(ProfileService) private readonly profile: ProfileService,
    @Inject(TemplateService) private readonly templates: TemplateService,
    @Inject(DocumentVaultService) private readonly vault: DocumentVaultService,
    @Inject(CalendarCheckService) private readonly checks: CalendarCheckService,
    @Inject(EventService) private readonly events: EventService,
    @Inject(AnalysisService) private readonly analyses: AnalysisService,
    @Inject(CounterService) private readonly counters: CounterService,
  ) {}

  build(dto: CreateApprovalDto): BuiltScope {
    const target = validateInto<object>(TARGET_BY_ACTION[dto.actionType], dto.target);
    const analysisId = dto.analysisId ?? null;
    const analysisRowId = analysisId === null ? null : this.analyses.forPreparation(analysisId).rowId;
    const built = (() => {
      switch (dto.actionType) {
        case "DOCUMENT_DRAFT":
          return this.documentDraft(target as DocumentDraftTarget, analysisId);
        case "CALENDAR_CREATE":
          return this.calendarCreate(target as CalendarCreateTarget, analysisId);
        case "CALENDAR_UPDATE":
          return this.calendarUpdate(target as CalendarUpdateTarget, analysisId);
        case "CALENDAR_DELETE":
          return this.calendarDelete(target as CalendarDeleteTarget, analysisId);
      }
    })();
    return { ...built, analysisRowId };
  }

  private documentDraft(t: DocumentDraftTarget, analysisId: string | null): Omit<BuiltScope, "analysisRowId"> {
    const template = this.templates.forApproval(t.templateId);
    const codeOf = new Map(template.fields.map((f) => [f.fieldKey, f.fieldCode]));
    const seen = new Set<string>();
    for (const m of t.fieldMappings) {
      if (seen.has(m.fieldKey)) throw invalid("같은 칸을 두 번 넣을 수 없습니다.");
      seen.add(m.fieldKey);
      const code = codeOf.get(m.fieldKey);
      if (code === undefined) throw invalid("양식에 없는 칸입니다.");
      if (code !== m.profileFieldId) throw invalid("양식 칸과 개인정보 항목이 맞지 않습니다.");
    }
    const fields = this.profile.approvalFields(t.fieldMappings.map((m) => m.profileFieldId));
    const documents = (t.documentIds ?? []).map((id) => {
      const d = this.vault.versionOf(id);
      if (!d) throw new ApiError(404, "NOT_FOUND", "보관 문서를 찾을 수 없습니다.");
      return d;
    });
    const usedFields = [...new Set(fields.map((f) => f.label))];
    return {
      scope: {
        actionType: "DOCUMENT_DRAFT",
        analysisId,
        templateId: template.templateId,
        templateVersion: template.version,
        fields: t.fieldMappings.map((m, i) => ({
          fieldKey: m.fieldKey,
          profileFieldId: m.profileFieldId,
          revision: fields[i]!.revision,
        })),
        documents: documents.map((d) => ({ documentId: d.documentId, version: d.version })),
      },
      summary: {
        usedFields,
        resources: [
          `개인정보 프로필 v${this.counters.get("profile")}`,
          `${template.title} 양식 v${template.version}`,
          ...documents.map((d) => `${d.title} v${d.version}`),
        ],
        output: DRAFT_OUTPUT,
        externalTransfer: NO_TRANSFER,
        calendarChanges: null,
      },
      resources: [
        ...uniqueBy(fields, (f) => f.fieldId).map((f) => ({
          type: "PROFILE_FIELD" as const,
          id: f.fieldId,
          revision: f.revision,
        })),
        { type: "TEMPLATE", id: template.templateId, revision: template.version },
        ...documents.map((d) => ({ type: "DOCUMENT" as const, id: d.documentId, revision: d.version })),
      ],
      audit: {
        targetType: "TEMPLATE",
        targetId: template.templateId,
        usedFields: [...new Set(fields.map((f) => f.fieldId))],
      },
    };
  }

  private calendarCreate(t: CalendarCreateTarget, analysisId: string | null): Omit<BuiltScope, "analysisRowId"> {
    const ids = t.candidates.map((c) => c.candidateId);
    if (new Set(ids).size !== ids.length) throw invalid("같은 후보를 두 번 넣을 수 없습니다.");
    const byId = new Map(this.checks.records(ids).map((r) => [`CND_${r.publicId}`, r]));
    if (byId.size !== ids.length) throw new ApiError(404, "NOT_FOUND", "일정 후보를 찾을 수 없습니다.");
    const records = t.candidates.map((ref) => {
      const r = byId.get(ref.candidateId)!;
      if (r.status !== "pending") throw invalid("검토 중인 후보만 등록할 수 있습니다.");
      if (r.changeType !== "CREATE")
        throw invalid("새 일정 후보만 등록할 수 있습니다. 변경·취소는 일정에서 처리해 주세요.");
      if (needsConfirmation(r)) throw invalid("확인이 필요한 후보는 먼저 수정해 주세요.");
      if (r.revision !== ref.revision) throw staleCandidate();
      return r;
    });
    const calendarChanges = records.map((r, i): CalendarChange => {
      const result = this.checks.evaluate(
        r,
        records.filter((o) => o.id !== r.id),
      );
      return {
        candidateId: ids[i]!,
        eventId: null,
        before: null,
        after: candidateValues(r),
        conflictNote: conflictNote(result, t.candidates[i]!.allowConflict),
      };
    });
    return {
      scope: {
        actionType: "CALENDAR_CREATE",
        analysisId,
        candidates: t.candidates.map((c) => ({
          candidateId: c.candidateId,
          revision: c.revision,
          allowConflict: c.allowConflict,
        })),
      },
      summary: calendarSummary(
        records.map((r) => `일정 후보 '${r.title}' v${r.revision}`),
        calendarChanges,
      ),
      resources: records.map((r, i) => ({ type: "CANDIDATE", id: ids[i]!, revision: r.revision })),
      audit: { usedFields: [] },
    };
  }

  private calendarUpdate(t: CalendarUpdateTarget, analysisId: string | null): Omit<BuiltScope, "analysisRowId"> {
    const hasCandidate = typeof t.fromCandidateId === "string";
    if (t.changes !== undefined && hasCandidate) throw invalid("changes와 fromCandidateId는 함께 보낼 수 없습니다.");
    if (t.changes === undefined && !hasCandidate) throw invalid("changes 또는 fromCandidateId가 필요합니다.");
    noStrayRevision(t);
    const event = this.activeEvent(t.eventId, t.eventRevision);
    const before = eventValues(event);
    const allowConflict = t.allowConflict ?? false;

    let after: CalendarUpdateScope["after"];
    let result: CheckResult | null = null;
    let candidate: CheckCandidate | null = null;
    if (hasCandidate) {
      candidate = this.sourceCandidate(t.fromCandidateId!, t.candidateRevision!, "UPDATE", event);
      after = { ...candidateValues(candidate), description: candidate.description };
      result = this.checks.evaluate(candidate, []);
    } else {
      after = applyChanges(event, t.changes!);
      const time = toDbTime({
        kind: event.kind,
        allDay: after.allDay,
        start: after.start,
        end: after.end,
        timeZone: after.timeZone,
      });
      after = { ...after, ...valuesOf(event.kind, time) };
      if (sameValues(after, { ...before, description: event.envelope.description })) {
        throw invalid("바뀐 값이 없습니다.");
      }
      if (event.kind === "EVENT") {
        const conflicts = this.checks.eventConflicts(time.startUtc!, time.endUtc!, [event.id]);
        result = { verdict: conflicts.length > 0 ? "CONFLICT" : "OK", duplicates: [], conflicts };
      }
    }
    const { description: _description, ...shown } = after;
    return {
      scope: {
        actionType: "CALENDAR_UPDATE",
        analysisId,
        targetId: t.eventId,
        eventId: t.eventId,
        eventRevision: event.revision,
        after,
        fromCandidateId: candidate ? t.fromCandidateId! : null,
        candidateRevision: candidate ? candidate.revision : null,
        allowConflict,
      },
      summary: calendarSummary(resourceNames(event, candidate), [
        {
          candidateId: candidate ? t.fromCandidateId! : null,
          eventId: t.eventId,
          before,
          after: shown,
          conflictNote: result ? conflictNote(result, allowConflict) : null,
        },
      ]),
      resources: eventResources(t.eventId, event, t.fromCandidateId ?? null, candidate),
      audit: { targetType: "EVENT", targetId: t.eventId, usedFields: [] },
    };
  }

  private calendarDelete(t: CalendarDeleteTarget, analysisId: string | null): Omit<BuiltScope, "analysisRowId"> {
    noStrayRevision(t);
    const event = this.activeEvent(t.eventId, t.eventRevision);
    const candidate =
      typeof t.fromCandidateId === "string"
        ? this.sourceCandidate(t.fromCandidateId, t.candidateRevision!, "CANCEL", event)
        : null;
    return {
      scope: {
        actionType: "CALENDAR_DELETE",
        analysisId,
        targetId: t.eventId,
        eventId: t.eventId,
        eventRevision: event.revision,
        fromCandidateId: candidate ? t.fromCandidateId! : null,
        candidateRevision: candidate ? candidate.revision : null,
      },
      summary: calendarSummary(resourceNames(event, candidate), [
        {
          candidateId: candidate ? t.fromCandidateId! : null,
          eventId: t.eventId,
          before: eventValues(event),
          after: null,
          conflictNote: null,
        },
      ]),
      resources: eventResources(t.eventId, event, t.fromCandidateId ?? null, candidate),
      audit: { targetType: "EVENT", targetId: t.eventId, usedFields: [] },
    };
  }

  /** 지우지 않은 일정이고 버전이 같아야 한다. */
  private activeEvent(eventId: string, revision: number): EventListRow {
    const event = this.events.active(eventId);
    if (!event) throw new ApiError(404, "NOT_FOUND", "일정을 찾을 수 없습니다.");
    if (event.revision !== revision) throw staleEvent();
    return event;
  }

  /** 변경·취소 안내 후보: 종류·대상·상태·버전·최신 버전을 확인한다. */
  private sourceCandidate(
    candidateId: string,
    revision: number,
    changeType: "UPDATE" | "CANCEL",
    event: EventListRow,
  ): CheckCandidate {
    const c = this.checks.records([candidateId])[0];
    if (!c) throw new ApiError(404, "NOT_FOUND", "일정 후보를 찾을 수 없습니다.");
    if (c.changeType !== changeType) throw invalid(`fromCandidateId는 ${changeType} 후보여야 합니다.`);
    if (c.targetEventId !== event.id) throw invalid("후보의 대상 일정이 eventId와 다릅니다.");
    if (c.status !== "pending") throw invalid("검토 중인 후보만 반영할 수 있습니다.");
    if (changeType === "UPDATE" && needsConfirmation(c)) throw invalid("확인이 필요한 후보는 먼저 수정해 주세요.");
    if (c.revision !== revision || !this.checks.isLatestVersion(c)) throw staleCandidate();
    return c;
  }

  /** 고정한 자료의 지금 버전. 없거나 지웠으면 null (E-03 결정 때 다시 비교한다) */
  currentRevision(ref: ResourceRef): number | null {
    const orNull = <T>(read: () => T): T | null => {
      try {
        return read();
      } catch (e) {
        if (e instanceof ApiError && e.getStatus() === 404) return null;
        throw e;
      }
    };
    switch (ref.type) {
      case "PROFILE_FIELD":
        return orNull(() => this.profile.approvalFields([ref.id])[0]!.revision);
      case "TEMPLATE":
        return orNull(() => this.templates.forApproval(ref.id).version);
      case "DOCUMENT":
        return this.vault.versionOf(ref.id)?.version ?? null;
      case "CANDIDATE":
        return this.checks.records([ref.id])[0]?.revision ?? null;
      case "EVENT":
        return this.events.active(ref.id)?.revision ?? null;
    }
  }
}

const invalid = (message: string) => new ApiError(400, "VALIDATION_ERROR", message);
const staleCandidate = () => new ApiError(409, "STALE_REVISION", "후보가 이미 수정되었습니다. 다시 조회해 주세요.");
const staleEvent = () => new ApiError(409, "STALE_REVISION", "일정이 이미 수정되었습니다. 다시 조회해 주세요.");

const needsConfirmation = (c: CheckCandidate): boolean => c.confirmationReasons.length > 0 || c.startUtc === null;

/** fromCandidateId 없이 candidateRevision만 보내면 400 */
function noStrayRevision(t: { fromCandidateId?: string | null; candidateRevision?: number | null }): void {
  if (typeof t.fromCandidateId !== "string" && t.candidateRevision !== undefined && t.candidateRevision !== null) {
    throw invalid("candidateRevision은 fromCandidateId와 함께 보내야 합니다.");
  }
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(key(i)) ? false : (seen.add(key(i)), true)));
}

function calendarSummary(resources: string[], calendarChanges: CalendarChange[]): ApprovalSummary {
  return { usedFields: [], resources, output: CALENDAR_OUTPUT, externalTransfer: NO_TRANSFER, calendarChanges };
}

function resourceNames(event: EventListRow, candidate: CheckCandidate | null): string[] {
  return [
    `일정 '${event.envelope.title}' v${event.revision}`,
    ...(candidate ? [`일정 후보 '${candidate.title}' v${candidate.revision}`] : []),
  ];
}

function eventResources(
  eventId: string,
  event: EventListRow,
  candidateId: string | null,
  candidate: CheckCandidate | null,
): ResourceRef[] {
  return [
    { type: "EVENT", id: eventId, revision: event.revision },
    ...(candidate && candidateId
      ? [{ type: "CANDIDATE" as const, id: candidateId, revision: candidate.revision }]
      : []),
  ];
}

function candidateValues(c: CheckCandidate): EventValues {
  const t = formatTimes(c.kind, c.startUtc, c.endUtc, c.timeZone, c.allDayStartOn, c.allDayEndOn);
  return { title: c.title, kind: c.kind, ...t, timeZone: c.timeZone, location: c.location };
}

function eventValues(e: EventListRow): EventValues {
  const t = formatTimes(e.kind, e.startUtc, e.endUtc, e.timeZone, e.allDayStartOn, e.allDayEndOn);
  return { title: e.envelope.title, kind: e.kind, ...t, timeZone: e.timeZone, location: e.envelope.location };
}

/** DB 시각 → 화면 값(시각 표기를 저장 형식에 맞춰 다시 만든다) */
function valuesOf(
  kind: string,
  time: ReturnType<typeof toDbTime>,
): Pick<EventValues, "start" | "end" | "allDay" | "timeZone"> {
  const t = formatTimes(kind, time.startUtc, time.endUtc, time.timeZone, time.allDayStartOn, time.allDayEndOn);
  return { ...t, timeZone: time.timeZone };
}

/** 일정의 현재 값에 changes를 합친다. 비울 수 없는 값(title·start·allDay·timeZone)에 null이면 400 */
function applyChanges(event: EventListRow, changes: EventChangesDto): CalendarUpdateScope["after"] {
  const sent = Object.entries(changes).filter(([, v]) => v !== undefined);
  if (sent.length === 0) throw invalid("바꿀 값을 하나 이상 보내 주세요.");
  for (const key of ["title", "start", "allDay", "timeZone"] as const) {
    if (changes[key] === null) throw invalid(`${key}는 비울 수 없습니다.`);
  }
  const current = eventValues(event);
  const pick = <T>(value: T | undefined, fallback: T): T => (value === undefined ? fallback : value);
  return {
    title: pick(changes.title, current.title),
    kind: event.kind,
    start: pick(changes.start, current.start),
    end: pick(changes.end, current.end),
    allDay: pick(changes.allDay, current.allDay),
    timeZone: pick(changes.timeZone, current.timeZone),
    location: emptyToNull(pick(changes.location, current.location)),
    description: emptyToNull(pick(changes.description, event.envelope.description)),
  };
}

const emptyToNull = (s: string | null): string | null => (s === null || s.trim() === "" ? null : s);

function sameValues(a: object, b: object): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

/** 검사 결과 → 승인 화면의 안내 문장. 중복·충돌이 없으면 null */
export function conflictNote(result: CheckResult, allowConflict: boolean): string | null {
  const parts: string[] = [];
  if (result.duplicates.length > 0) parts.push("이미 있는 일정과 중복일 수 있습니다.");
  for (const c of result.conflicts) {
    parts.push(`'${c.title}' ${c.eventId !== null ? "일정과" : "후보와"} ${c.overlapMinutes}분 겹칩니다.`);
  }
  if (parts.length === 0) return null;
  const note = parts.join(" ");
  return result.conflicts.length > 0 && allowConflict ? `${note} (충돌 허용)` : note;
}
