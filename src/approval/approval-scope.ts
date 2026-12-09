import type { ResourceType } from "./approval-invalidator.js";

/**
 * 승인 봉투(approvals.scope_ciphertext). AAD "approvals|approvalId|1|scope".
 * 실행(D-03, H-01, H-03, H-04)은 scope만 읽는다. ExecutionService가 targetId를 URL의 ID와 비교한다.
 * 목적과 요약도 같은 봉투에 넣는다(목적에 개인정보가 섞일 수 있다).
 */

/** 화면에 보여주는 일정 값 */
export interface EventValues {
  title: string;
  kind: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  timeZone: string | null;
  location: string | null;
}

export interface CalendarChange {
  candidateId: string | null;
  eventId: string | null;
  before: EventValues | null;
  after: EventValues | null;
  conflictNote: string | null;
}

export interface ApprovalSummary {
  usedFields: string[];
  resources: string[];
  output: string;
  externalTransfer: string;
  calendarChanges: CalendarChange[] | null;
}

export interface DocumentDraftScope {
  actionType: "DOCUMENT_DRAFT";
  analysisId: string | null;
  templateId: string;
  templateVersion: number;
  /** 칸 → 개인정보 항목(field_code)과 고정한 revision */
  fields: { fieldKey: string; profileFieldId: string; revision: number }[];
  documents: { documentId: string; version: number }[];
}

export interface CalendarCreateScope {
  actionType: "CALENDAR_CREATE";
  analysisId: string | null;
  candidates: { candidateId: string; revision: number; allowConflict: boolean }[];
}

export interface CalendarUpdateScope {
  actionType: "CALENDAR_UPDATE";
  analysisId: string | null;
  targetId: string;
  eventId: string;
  eventRevision: number;
  /** 바꾼 뒤의 값 전부 (API 형식. 실행 때 toDbTime으로 바꾼다) */
  after: EventValues & { description: string | null };
  fromCandidateId: string | null;
  candidateRevision: number | null;
  allowConflict: boolean;
}

export interface CalendarDeleteScope {
  actionType: "CALENDAR_DELETE";
  analysisId: string | null;
  targetId: string;
  eventId: string;
  eventRevision: number;
  fromCandidateId: string | null;
  candidateRevision: number | null;
}

export type ApprovalScope = DocumentDraftScope | CalendarCreateScope | CalendarUpdateScope | CalendarDeleteScope;

/** 저장하는 봉투 전체 */
export type StoredScope = ApprovalScope & { purpose: string; summary: ApprovalSummary };

/** approval_resources 한 줄: 고정한 자료와 버전 */
export interface ResourceRef {
  type: ResourceType;
  id: string;
  revision: number;
}

export const scopeAad = (approvalUuid: string): string => `approvals|${approvalUuid}|1|scope`;
