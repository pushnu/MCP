export interface AuditLogItemResponse {
  logId: string;
  occurredAt: string;
  actor: "USER" | "SYSTEM" | "AI_TOOL";
  channel: "HTTP" | "MCP";
  action: string;
  result: "SUCCEEDED" | "FAILED" | "BLOCKED";
  reasonCode: string | null;
  approvalId: string | null;
  operationId: string | null;
  target: { type: string; id: string | null } | null;
  usedFields: string[];
  message: string;
}

export interface AuditLogListResponse {
  items: AuditLogItemResponse[];
  nextCursor: string | null;
}
