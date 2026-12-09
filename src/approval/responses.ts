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
