import type { ApprovalSummary } from "./approval-scope.js";
import type { ApprovalActionType } from "./dto/create-approval.dto.js";

export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "IN_USE" | "COMPLETED" | "INVALIDATED";

/** E-01 승인 요청 만들기 */
export interface ApprovalResponse {
  approvalId: string;
  status: ApprovalStatus;
  actionType: ApprovalActionType;
  purpose: string;
  summary: ApprovalSummary;
  scopeHash: string;
  expiresAt: string;
  createdAt: string;
}

/** E-02 승인 상세 조회 */
export interface ApprovalDetailResponse {
  approvalId: string;
  actionType: ApprovalActionType;
  status: ApprovalStatus;
  purpose: string;
  summary: ApprovalSummary;
  frozenScope: FrozenScope;
  scopeHash: string;
  decidedAt: string | null;
  expiresAt: string;
  executions: { operationId: string; result: string; executedAt: string }[];
  invalidatedReason: string | null;
}

/** approval_resources로 만든 고정 범위 */
export type FrozenScope =
  | {
      profileFields: { profileFieldId: string; revision: number }[];
      templateId: string | null;
      templateVersion: number | null;
      documents?: { documentId: string; version: number }[];
    }
  | { candidates: { candidateId: string; revision: number }[] }
  | { eventId: string; eventRevision: number; candidateId?: string; candidateRevision?: number };

/** E-03 승인·거절 결정 */
export interface DecisionResponse {
  approvalId: string;
  status: "APPROVED" | "REJECTED";
  decidedAt: string;
  expiresAt: string | null;
}
