import type { CandidateKind, CandidateStatus } from "./dto/find-candidates.query.js";

export interface CandidateOrigin {
  type: "ANALYSIS" | "ICS" | "GOOGLE_CALENDAR" | "MANUAL";
  sourceId: string | null;
  analysisId: string | null;
  importId: string | null;
}

export interface CandidateItemResponse {
  candidateId: string;
  revision: number;
  kind: CandidateKind;
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  timeZone: string | null;
  location: string | null;
  status: CandidateStatus;
  needsConfirmation: boolean;
  confirmationReasons: string[];
  origin: CandidateOrigin;
  relatedEventId: string | null;
  registeredEventId: string | null;
  lastCheck: { verdict: string; checkedAt: string } | null;
  createdAt: string;
}

export interface CandidateListResponse {
  items: CandidateItemResponse[];
  nextCursor: string | null;
}

export interface CandidateConflict {
  eventId: string | null;
  candidateId: string | null;
  title: string;
  start: string | null;
  end: string | null;
  overlapMinutes: number;
}

export interface CandidateDetailResponse extends Omit<CandidateItemResponse, "lastCheck"> {
  description: string | null;
  evidence: { blockId: string; quote: string }[];
  externalUid: string | null;
  diff: { field: string; before: string | boolean | null; after: string | boolean | null }[] | null;
  lastCheck: {
    verdict: string;
    checkedAt: string;
    duplicates: { eventId: string | null; candidateId: string | null; reason: string }[];
    conflicts: CandidateConflict[];
  } | null;
  history: { revision: number; changedBy: "USER" | "SYSTEM"; changedAt: string }[];
}

/** G-05 일정 후보 수정·제외 */
export interface UpdateCandidateResponse {
  candidateId: string;
  revision: number;
  status: CandidateStatus;
  needsConfirmation: boolean;
  confirmationReasons: string[];
  invalidatedApprovals: string[];
  updatedAt: string;
}

/** H-02 로컬 일정 한 건 */
export interface EventItemResponse {
  eventId: string;
  revision: number;
  kind: CandidateKind;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  timeZone: string;
  location: string | null;
  description: string | null;
  origin: {
    type: "CANDIDATE" | "MANUAL";
    candidateId: string | null;
    sourceId: string | null;
    externalUid: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

export interface EventListResponse {
  items: EventItemResponse[];
  calendarRevision: number;
  nextCursor: string | null;
}

/** G-06 일정 충돌·중복 확인 */
export interface CheckResponse {
  checkedAt: string;
  calendarRevision: number;
  results: {
    candidateId: string;
    candidateRevision: number;
    verdict: "OK" | "DUPLICATE" | "NEEDS_CONFIRMATION" | "CONFLICT";
    duplicates: {
      eventId: string | null;
      candidateId: string | null;
      reason: "SAME_EXTERNAL_UID" | "SAME_SOURCE_AND_TIME" | "ALREADY_REGISTERED";
    }[];
    conflicts: CandidateConflict[];
  }[];
}

/** H-01 후보별 등록 결과 */
export interface CreateEventResult {
  candidateId: string;
  status: "CREATED" | "SKIPPED_DUPLICATE" | "BLOCKED_CONFLICT" | "BLOCKED_STALE" | "ALREADY_REGISTERED";
  eventId: string | null;
  conflictAcknowledged: boolean;
  reason: string | null;
}

/** H-01 승인된 일정 등록 (alreadyProcessed는 ExecutionService가 붙인다) */
export interface CreateEventsResponse {
  approvalId: string;
  results: CreateEventResult[];
  createdCount: number;
  calendarRevision: number;
}

/** H-03에서 바뀔 수 있는 일정 값 */
export type EventField = "title" | "kind" | "start" | "end" | "allDay" | "timeZone" | "location" | "description";

export interface UpdateEventResponse {
  eventId: string;
  revision: number;
  changedFields: EventField[];
  before: Partial<Pick<EventItemResponse, EventField>>;
  after: Partial<Pick<EventItemResponse, EventField>>;
  conflicts: CandidateConflict[];
  fromCandidateId: string | null;
  calendarRevision: number;
  updatedAt: string;
}

export interface DeleteEventResponse {
  eventId: string;
  deleted: boolean;
  fromCandidateId: string | null;
  calendarRevision: number;
}
