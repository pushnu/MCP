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

/** 목록에 쓰는 한 행. 파일 암호문은 읽지 않는다. */
export interface DocumentListRow {
  id: number;
  publicId: string;
  docType: DocType;
  envelope: DocumentEnvelope;
  currentVersion: number;
  sizeBytes: number;
  issuedOn: string | null;
  expiresOn: string | null;
  /** 정렬 값: updated_at, 없으면 created_at (초 단위 UTC) */
  sortedAt: number;
}

interface ListRaw {
  id: number;
  public_id: string;
  document_type_code: DocType;
  metadata_ciphertext: Buffer;
  current_version: number;
  size_bytes: number;
  issued_on: string | null;
  expires_on: string | null;
  sorted_at: number;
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

  /**
   * 최근 수정 순(updated_at, 없으면 created_at 내림차순, id 내림차순) 한 묶음.
   * after가 있으면 그 행 다음부터 읽는다. 종류·만료일은 평문이라 SQL로 거른다.
   */
  findPage(
    filter: { docType?: DocType; expiringBefore?: string },
    after: { sortedAt: number; id: number } | null,
    limit: number,
  ): DocumentListRow[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.docType) {
      where.push("document_type_code = ?");
      params.push(filter.docType);
    }
    if (filter.expiringBefore) {
      where.push("expires_on IS NOT NULL AND expires_on < ?");
      params.push(filter.expiringBefore);
    }
    if (after) {
      where.push("(COALESCE(updated_at, created_at) < ? OR (COALESCE(updated_at, created_at) = ? AND id < ?))");
      params.push(after.sortedAt, after.sortedAt, after.id);
    }
    const rows = this.db.conn
      .prepare(
        `SELECT id, public_id, document_type_code, metadata_ciphertext, current_version, size_bytes, issued_on, expires_on,
                COALESCE(updated_at, created_at) AS sorted_at
           FROM documents
          ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
          ORDER BY sorted_at DESC, id DESC
          LIMIT ?`,
      )
      .all(...params, limit) as ListRaw[];
    return rows.map((r) => ({
      id: r.id,
      publicId: r.public_id,
      docType: r.document_type_code,
      envelope: this.crypto.openJson<DocumentEnvelope>(
        r.metadata_ciphertext,
        documentAad(r.public_id, r.current_version, "metadata"),
      ),
      currentVersion: r.current_version,
      sizeBytes: r.size_bytes,
      issuedOn: r.issued_on,
      expiresOn: r.expires_on,
      sortedAt: r.sorted_at,
    }));
  }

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
