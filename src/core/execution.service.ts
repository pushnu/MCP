import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { Db } from "./db.js";
import { FieldCrypto } from "./field-crypto.js";

export type ActionType = "DOCUMENT_DRAFT" | "CALENDAR_CREATE" | "CALENDAR_UPDATE" | "CALENDAR_DELETE";

export interface ExecutionCommand {
  approvalId: string;
  operationId: string;
  actionType: ActionType;
  /** H-03·H-04의 URL eventId. 승인 대상과 같아야 한다. */
  targetId?: string;
}

export interface ExecutionOutcome<T> {
  status: number;
  body: T;
}

interface ApprovalRow {
  id: number;
  public_id: string;
  action_type: string;
  status: string;
  scope_ciphertext: Buffer;
  expires_at: number;
}

interface OperationRow {
  approval_public_id: string;
  action_type: string;
  target_id: string | null;
  status: string;
  result_ciphertext: Buffer | null;
}

@Injectable()
export class ExecutionService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /**
   * HTTP와 MCP가 함께 쓰는 유일한 실행 입구.
   * verify: 고정한 버전과 현재 버전 비교(다르면 throw). run: 실제 변경. 둘 다 동기 함수이고 한 트랜잭션이다.
   */
  execute<S extends { targetId?: string }, T extends object>(
    cmd: ExecutionCommand,
    handler: { verify(scope: S): void; run(scope: S): ExecutionOutcome<T> },
  ): ExecutionOutcome<T & { alreadyProcessed: boolean }> {
    return this.db.tx(() => {
      const c = this.db.conn;
      const aad = `operations|${cmd.operationId}|1|result`;
      const target = cmd.targetId ?? null;

      const prev = c
        .prepare(
          `SELECT a.public_id AS approval_public_id, o.action_type, o.target_id, o.status, o.result_ciphertext
             FROM operations o JOIN approvals a ON a.id = o.approval_id
            WHERE o.operation_id = ?`,
        )
        .get(cmd.operationId) as OperationRow | undefined;
      if (prev) {
        if (
          prev.approval_public_id !== cmd.approvalId ||
          prev.action_type !== cmd.actionType ||
          prev.target_id !== target
        )
          throw new ApiError(409, "OPERATION_MISMATCH", "같은 실행 ID에 다른 요청입니다.");
        if (prev.status !== "SUCCEEDED" || !prev.result_ciphertext)
          throw new ApiError(409, "RECONCILIATION_REQUIRED", "이전 실행 결과를 먼저 확인해야 합니다.");
        return {
          status: 200,
          body: { ...this.crypto.openJson<T>(prev.result_ciphertext, aad), alreadyProcessed: true },
        };
      }

      const a = c.prepare("SELECT * FROM approvals WHERE public_id = ?").get(cmd.approvalId) as ApprovalRow | undefined;
      if (!a) throw new ApiError(404, "NOT_FOUND", "승인 요청을 찾을 수 없습니다.");
      if (a.status === "INVALIDATED")
        throw new ApiError(409, "STALE_APPROVAL", "승인 이후 자료가 바뀌었습니다. 다시 승인해 주세요.");
      const now = Math.floor(Date.now() / 1000);
      if (a.status !== "APPROVED" || a.expires_at <= now)
        throw new ApiError(403, "APPROVAL_REQUIRED", "유효한 승인이 필요합니다.");
      if (a.action_type !== cmd.actionType) throw new ApiError(403, "SCOPE_MISMATCH", "승인한 동작과 다릅니다.");
      const scope = this.crypto.openJson<S>(a.scope_ciphertext, `approvals|${a.public_id}|1|scope`);
      if ((scope.targetId ?? null) !== target) throw new ApiError(403, "SCOPE_MISMATCH", "승인한 대상과 다릅니다.");

      handler.verify(scope);
      c.prepare(
        `INSERT INTO operations(operation_id, approval_id, action_type, target_id, status) VALUES (?, ?, ?, ?, 'RUNNING')`,
      ).run(cmd.operationId, a.id, cmd.actionType, target);
      const out = handler.run(scope);
      c.prepare(
        `UPDATE operations SET status = 'SUCCEEDED', http_status = ?, result_ciphertext = ?, finished_at = ? WHERE operation_id = ?`,
      ).run(out.status, this.crypto.sealJson(out.body, aad), now, cmd.operationId);
      c.prepare(`UPDATE approvals SET status = 'COMPLETED' WHERE id = ?`).run(a.id);
      return { status: out.status, body: { ...out.body, alreadyProcessed: false } };
    });
  }
}
