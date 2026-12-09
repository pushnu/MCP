import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { scopeAad, type ResourceRef, type StoredScope } from "./approval-scope.js";

/** 복호화한 승인 한 행 */
export interface ApprovalRow {
  id: number;
  publicId: string;
  actionType: string;
  status: string;
  stored: StoredScope;
  scopeHash: string;
  decidedAt: number | null;
  expiresAt: number;
  invalidatedReason: string | null;
  createdAt: number;
}

export interface NewApproval {
  publicId: string;
  actionType: string;
  analysisRowId: number | null;
  stored: StoredScope;
  scopeHash: string;
  resources: ResourceRef[];
  createdAt: number;
  expiresAt: number;
}

/** approvals·approval_resources. 봉투(scope)는 여기서만 암호화한다. */
@Injectable()
export class ApprovalRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** PENDING 승인과 고정한 자료를 넣는다. Db.tx 안에서 부른다. */
  insert(a: NewApproval): void {
    const { lastInsertRowid } = this.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, analysis_id, status, scope_ciphertext, scope_hash, expires_at,
                               created_at)
         VALUES (?, ?, ?, 'PENDING', ?, ?, ?, ?)`,
      )
      .run(
        a.publicId,
        a.actionType,
        a.analysisRowId,
        this.crypto.sealJson(a.stored, scopeAad(a.publicId)),
        a.scopeHash,
        a.expiresAt,
        a.createdAt,
      );
    const insert = this.db.conn.prepare(
      "INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision) VALUES (?, ?, ?, ?)",
    );
    for (const r of a.resources) insert.run(lastInsertRowid, r.type, r.id, r.revision);
  }

  /** 승인 하나. 없으면 null. 봉투가 맞지 않으면 422(FieldCrypto) */
  find(uuid: string): ApprovalRow | null {
    const r = this.db.conn
      .prepare(
        `SELECT id, public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at,
                invalidated_reason, created_at
           FROM approvals WHERE public_id = ?`,
      )
      .get(uuid) as
      | {
          id: number;
          public_id: string;
          action_type: string;
          status: string;
          scope_ciphertext: Buffer;
          scope_hash: string;
          decided_at: number | null;
          expires_at: number;
          invalidated_reason: string | null;
          created_at: number;
        }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      publicId: r.public_id,
      actionType: r.action_type,
      status: r.status,
      stored: this.crypto.openJson<StoredScope>(r.scope_ciphertext, scopeAad(r.public_id)),
      scopeHash: r.scope_hash,
      decidedAt: r.decided_at,
      expiresAt: r.expires_at,
      invalidatedReason: r.invalidated_reason,
      createdAt: r.created_at,
    };
  }

  /** 고정한 자료. 넣은 순서대로 */
  resources(approvalRowId: number): ResourceRef[] {
    return this.db.conn
      .prepare(
        `SELECT resource_type AS type, resource_id AS id, resource_revision AS revision
           FROM approval_resources WHERE approval_id = ? ORDER BY rowid`,
      )
      .all(approvalRowId) as ResourceRef[];
  }

  /** 실행 이력. 시작 순 */
  operations(
    approvalRowId: number,
  ): { operationId: string; status: string; startedAt: number; finishedAt: number | null }[] {
    return this.db.conn
      .prepare(
        `SELECT operation_id AS operationId, status, started_at AS startedAt, finished_at AS finishedAt
           FROM operations WHERE approval_id = ? ORDER BY started_at, rowid`,
      )
      .all(approvalRowId) as { operationId: string; status: string; startedAt: number; finishedAt: number | null }[];
  }

  /**
   * PENDING인 승인만 결정한다. 승인이면 사용 기한(expiresAt)을 다시 잡고, 거절 사유는 암호화해 둔다.
   * 이미 결정됐으면 false
   */
  decide(d: {
    id: number;
    publicId: string;
    status: "APPROVED" | "REJECTED";
    decidedAt: number;
    expiresAt: number;
    reason: string | null;
  }): boolean {
    const reason = d.reason === null ? null : this.crypto.seal(d.reason, `approvals|${d.publicId}|1|decision_reason`);
    const { changes } = this.db.conn
      .prepare(
        `UPDATE approvals SET status = ?, decided_at = ?, expires_at = ?, decision_reason_ciphertext = ?
          WHERE id = ? AND status = 'PENDING'`,
      )
      .run(d.status, d.decidedAt, d.expiresAt, reason, d.id);
    return changes === 1;
  }

  /** 결정 전 승인을 INVALIDATED로 바꾼다(고정한 자료가 바뀐 경우). */
  invalidate(id: number, reason: string): void {
    this.db.conn
      .prepare(
        "UPDATE approvals SET status = 'INVALIDATED', invalidated_reason = ? WHERE id = ? AND status = 'PENDING'",
      )
      .run(reason, id);
  }
}
