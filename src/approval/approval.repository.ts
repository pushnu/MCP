import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { scopeAad, type ResourceRef, type StoredScope } from "./approval-scope.js";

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
}
