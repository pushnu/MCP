import { Inject, Injectable } from "@nestjs/common";
import { toApiId } from "../common/ids.js";
import { Db } from "../core/db.js";

export type ResourceType = "PROFILE_FIELD" | "DOCUMENT" | "TEMPLATE" | "CANDIDATE" | "EVENT";

/**
 * 자료가 바뀌면 그 자료를 고정한 PENDING·APPROVED 승인을 INVALIDATED로 바꾼다.
 * 반드시 자료를 바꾸는 트랜잭션 안에서 부른다 (01 공통 설계 9장).
 */
@Injectable()
export class ApprovalInvalidator {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** id: approval_resources.resource_id에 저장한 값. 무효가 된 승인 ID(APR_…) 목록을 돌려준다. */
  invalidate(type: ResourceType, id: string, reason: string = `${type}_CHANGED`): string[] {
    const c = this.db.conn;
    if (!c.inTransaction) throw new Error("ApprovalInvalidator.invalidate must run inside Db.tx");
    const rows = c
      .prepare(
        `SELECT a.id, a.public_id FROM approvals a
           JOIN approval_resources r ON r.approval_id = a.id
          WHERE r.resource_type = ? AND r.resource_id = ? AND a.status IN ('PENDING', 'APPROVED')`,
      )
      .all(type, id) as { id: number; public_id: string }[];
    const update = c.prepare(`UPDATE approvals SET status = 'INVALIDATED', invalidated_reason = ? WHERE id = ?`);
    for (const row of rows) update.run(reason, row.id);
    return rows.map((row) => toApiId("APR", row.public_id));
  }
}
