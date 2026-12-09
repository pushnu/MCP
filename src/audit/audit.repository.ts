import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { AUDIT_ACTIONS } from "./audit.types.js";

export interface AuditLogRow {
  id: number;
  publicId: string;
  occurredAt: number;
  actor: "USER" | "SYSTEM" | "AI_TOOL";
  channel: "HTTP" | "MCP";
  action: (typeof AUDIT_ACTIONS)[number];
  result: "SUCCEEDED" | "FAILED" | "BLOCKED";
  reasonCode: string | null;
  approvalPublicId: string | null;
  operationId: string | null;
  targetType: string | null;
  targetId: string | null;
  usedFields: string;
}

export interface AuditFilter {
  action?: string;
  result?: string;
  approvalUuid?: string;
  targetId?: string;
  from?: number;
  to?: number;
}

/** 기록은 추가만 한다(수정·삭제는 트리거가 막는다). 조회는 명세의 channel(HTTP·MCP)과 action만 준다. */
@Injectable()
export class AuditRepository {
  constructor(@Inject(Db) private readonly db: Db) {}

  list(filter: AuditFilter, after: [number, number] | null, limit: number): AuditLogRow[] {
    const where = ["l.channel IN ('HTTP', 'MCP')", `l.action IN (${AUDIT_ACTIONS.map(() => "?").join(", ")})`];
    const params: (string | number)[] = [...AUDIT_ACTIONS];
    const add = (sql: string, value: string | number | undefined) => {
      if (value === undefined) return;
      where.push(sql);
      params.push(value);
    };
    add("l.action = ?", filter.action);
    add("l.result = ?", filter.result);
    add("a.public_id = ?", filter.approvalUuid);
    add("l.target_id = ?", filter.targetId);
    add("l.occurred_at >= ?", filter.from);
    add("l.occurred_at <= ?", filter.to);
    if (after) {
      where.push("(l.occurred_at < ? OR (l.occurred_at = ? AND l.id < ?))");
      params.push(after[0], after[0], after[1]);
    }
    return this.db.conn
      .prepare(
        `SELECT l.id, l.public_id AS publicId, l.occurred_at AS occurredAt, l.actor, l.channel, l.action, l.result,
                l.reason_code AS reasonCode, a.public_id AS approvalPublicId, l.operation_id AS operationId,
                l.target_type AS targetType, l.target_id AS targetId, l.used_fields AS usedFields
           FROM audit_logs l LEFT JOIN approvals a ON a.id = l.approval_id
          WHERE ${where.join(" AND ")}
          ORDER BY l.occurred_at DESC, l.id DESC LIMIT ?`,
      )
      .all(...params, limit) as AuditLogRow[];
  }

  /**
   * 항목 코드 → 이름 (field_types.label). 개인정보 값이 아닌 고정 자료라 직접 읽는다.
   * 직접 입력(CUSTOM) 항목은 사용자가 쓴 이름이 봉투 안에 있어 '직접 입력'으로만 보여준다.
   */
  fieldLabels(codes: string[]): Map<string, string> {
    if (codes.length === 0) return new Map();
    const rows = this.db.conn
      .prepare("SELECT code, label FROM field_types WHERE code IN (SELECT value FROM json_each(?))")
      .all(JSON.stringify(codes)) as { code: string; label: string }[];
    return new Map(rows.map((r) => [r.code, r.label]));
  }
}
