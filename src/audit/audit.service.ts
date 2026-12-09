import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ApiError } from "../common/api-error.js";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { auditMessage } from "./audit-messages.js";
import { AuditRepository, type AuditFilter } from "./audit.repository.js";
import type { AuditEntry } from "./audit.types.js";
import type { FindAuditLogsQuery } from "./dto/find-audit-logs.query.js";
import type { AuditLogListResponse } from "./responses.js";

const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const ID = /^[A-Za-z0-9_:.-]{1,100}$/;

/**
 * 성공 기록은 실행 트랜잭션 안에서, 실패·차단 기록은 실행이 되돌려진 뒤 별도 트랜잭션에서 write를 부른다.
 */
@Injectable()
export class AuditService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditRepository) private readonly repo: AuditRepository,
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

  /** I-03 실행 기록 조회. 최신순(occurred_at, id 내림차순). INTERNAL 경로와 명세에 없는 action은 뺀다. */
  find(q: FindAuditLogsQuery): AuditLogListResponse {
    const from = q.from === undefined ? undefined : toSeconds(q.from);
    const to = q.to === undefined ? undefined : toSeconds(q.to);
    if (from !== undefined && to !== undefined && from > to) {
      throw new ApiError(400, "VALIDATION_ERROR", "시작 시각이 종료 시각보다 늦습니다.", { fields: ["from", "to"] });
    }
    const cursorFilter = {
      action: q.action ?? null,
      result: q.result ?? null,
      approvalId: q.approvalId ?? null,
      targetId: q.targetId ?? null,
      from: q.from ?? null,
      to: q.to ?? null,
    };
    const after =
      q.cursor === undefined ? null : (decodeCursor(q.cursor, cursorFilter, ["number", "number"]) as [number, number]);
    // 형식이 다른 승인 ID는 어떤 기록과도 맞지 않는다.
    const approvalUuid = q.approvalId === undefined ? undefined : (/^APR_(.+)$/.exec(q.approvalId)?.[1] ?? "");
    const filter: AuditFilter = { action: q.action, result: q.result, approvalUuid, targetId: q.targetId, from, to };

    const rows = this.repo.list(filter, after, q.limit + 1);
    const page = rows.slice(0, q.limit);
    const codes = page.map((r) => JSON.parse(r.usedFields) as string[]);
    const labels = this.repo.fieldLabels([...new Set(codes.flat())]);
    const items = page.map((r, i) => {
      const usedFields = codes[i]!.map((c) => (c.startsWith("CUSTOM:") ? "직접 입력" : (labels.get(c) ?? c)));
      return {
        logId: toApiId("LOG", r.publicId),
        occurredAt: new Date(r.occurredAt * 1000).toISOString().replace(".000Z", "Z"),
        actor: r.actor,
        channel: r.channel,
        action: r.action,
        result: r.result,
        reasonCode: r.reasonCode,
        approvalId: r.approvalPublicId === null ? null : toApiId("APR", r.approvalPublicId),
        operationId: r.operationId,
        target: r.targetType === null ? null : { type: r.targetType, id: r.targetId },
        usedFields,
        message: auditMessage(r.action, r.result, r.reasonCode, usedFields),
      };
    });
    const last = page.at(-1);
    return {
      items,
      nextCursor: rows.length > q.limit && last ? encodeCursor([last.occurredAt, last.id], cursorFilter) : null,
    };
  }
}

/** ISO 8601 시각 → 초 단위 UTC */
const toSeconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
