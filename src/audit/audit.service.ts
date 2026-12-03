import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { fromApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import type { AuditEntry } from "./audit.types.js";

const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const ID = /^[A-Za-z0-9_:.-]{1,100}$/;

/**
 * 성공 기록은 실행 트랜잭션 안에서, 실패·차단 기록은 실행이 되돌려진 뒤 별도 트랜잭션에서 write를 부른다.
 * 조회(find)와 API는 I-03에서 만든다.
 */
@Injectable()
export class AuditService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  write(e: AuditEntry): void {
    const used = e.usedFields ?? [];
    // 코드 형식이 아닌 값은 개인정보일 수 있으므로 저장하지 않고 개발 중에 바로 드러나게 한다.
    for (const v of [e.reasonCode, e.targetType]) if (v !== undefined && !CODE.test(v)) throw new Error("audit code");
    for (const v of [e.targetId, e.operationId, ...used])
      if (v !== undefined && !ID.test(v)) throw new Error("audit id");
    const approvalUuid = e.approvalId === undefined ? null : fromApiId("APR", e.approvalId);

    this.db.tx(() => {
      this.db.conn
        .prepare(
          `INSERT INTO audit_logs(public_id, occurred_at, actor, channel, action, result, reason_code,
                                  approval_id, operation_id, target_type, target_id, used_fields)
           VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT id FROM approvals WHERE public_id = ?), ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          this.clock.now(),
          e.actor,
          e.channel,
          e.action,
          e.result,
          e.reasonCode ?? null,
          approvalUuid,
          e.operationId ?? null,
          e.targetType ?? null,
          e.targetId ?? null,
          JSON.stringify(used),
        );
    });
  }
}
