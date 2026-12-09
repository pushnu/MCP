/** I-03 명세의 action. 명세에 없는 내부 action(VAULT_* 등)이 필요하면 A-02~A-04를 구현할 때 별도 목록으로 더한다. */
export const AUDIT_ACTIONS = [
  "APPROVAL_CREATED",
  "APPROVAL_DECIDED",
  "DRAFT_CREATED",
  "DRAFT_EXPORTED",
  "DOCUMENT_EXPORTED",
  "EVENT_CREATED",
  "EVENT_UPDATED",
  "EVENT_DELETED",
  "AI_TRANSFER",
  "TOOL_CALL",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** 명세(I-03)에 없는 내부 action. A-02~A-04가 쓴다. */
export const INTERNAL_AUDIT_ACTIONS = ["VAULT_SETUP", "VAULT_LOCKED"] as const;

export type InternalAuditAction = (typeof INTERNAL_AUDIT_ACTIONS)[number];

/**
 * 감사 기록 한 줄. 값이 들어갈 길을 없애려고 코드와 ID만 받는다(자유 문자열 없음).
 * - reasonCode: 오류 코드(예: STALE_APPROVAL)
 * - approvalId: API ID(APR_…)
 * - targetId: API ID(DOC_…) 또는 항목 코드
 * - usedFields: 개인정보 항목 코드(field_code) 목록
 */
export interface AuditEntry {
  actor: "USER" | "SYSTEM" | "AI_TOOL";
  channel: "HTTP" | "MCP" | "INTERNAL";
  action: AuditAction | InternalAuditAction;
  result: "SUCCEEDED" | "FAILED" | "BLOCKED";
  reasonCode?: string;
  approvalId?: string;
  operationId?: string;
  targetType?: string;
  targetId?: string;
  usedFields?: string[];
}
