import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";

export interface NewPreview {
  publicId: string;
  sourceRowId: number;
  provider: string;
  model: string;
  purposes: string[];
  /** 전송할 JSON 바이트 그대로 */
  payload: Buffer;
  payloadHash: string;
  expiresAt: number;
}

/** AAD = "analysis_previews|public_id|1|payload" */
export const previewAad = (publicId: string): string => `analysis_previews|${publicId}|1|payload`;

@Injectable()
export class AnalysisPreviewRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  insert(p: NewPreview): void {
    this.db.conn
      .prepare(
        `INSERT INTO analysis_previews(public_id, source_id, provider, model, purposes, payload_ciphertext, payload_hash, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        p.publicId,
        p.sourceRowId,
        p.provider,
        p.model,
        JSON.stringify(p.purposes),
        this.crypto.seal(p.payload, previewAad(p.publicId)),
        p.payloadHash,
        p.expiresAt,
      );
  }
}
