import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import type { DocType } from "./dto/document-metadata.dto.js";

/** metadata_ciphertext 안의 봉투 */
export interface DocumentEnvelope {
  fileName: string;
  mimeType: string;
  title: string;
  tags: string[];
  note: string | null;
}

export interface NewDocument {
  /** documents.public_id (UUID) */
  publicId: string;
  docType: DocType;
  content: Buffer;
  envelope: DocumentEnvelope;
  contentHmac: Buffer;
  issuedOn: string | null;
  expiresOn: string | null;
  /** 초 단위 UTC */
  now: number;
}

/** AAD = "documents|public_id|버전|file" 또는 "…|metadata" */
export const documentAad = (publicId: string, version: number, part: "file" | "metadata"): string =>
  `documents|${publicId}|${version}|${part}`;

@Injectable()
export class DocumentVaultRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** 현재 파일의 HMAC 지문이 같은 문서. 없으면 null */
  findByHmac(hmac: Buffer): { publicId: string; version: number } | null {
    const row = this.db.conn
      .prepare("SELECT public_id, current_version FROM documents WHERE content_hmac = ? ORDER BY id LIMIT 1")
      .get(hmac) as { public_id: string; current_version: number } | undefined;
    return row ? { publicId: row.public_id, version: row.current_version } : null;
  }

  /** 파일과 정보를 함께 암호화해 버전 1로 저장한다. */
  insert(d: NewDocument): void {
    const file = this.crypto.seal(d.content, documentAad(d.publicId, 1, "file"));
    const metadata = this.crypto.sealJson(d.envelope, documentAad(d.publicId, 1, "metadata"));
    this.db.conn
      .prepare(
        `INSERT INTO documents(public_id, document_type_code, file_ciphertext, metadata_ciphertext, issued_on, expires_on,
                               current_version, size_bytes, content_hmac, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        d.publicId,
        d.docType,
        file,
        metadata,
        d.issuedOn,
        d.expiresOn,
        d.content.length,
        d.contentHmac,
        d.now,
        d.now,
      );
  }
}
