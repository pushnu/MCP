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
  /** 휴지통으로 옮긴 시각. null이면 휴지통 밖 */
  trashedAt: number | null;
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
  trashed_at: number | null;
}

/** 상세 조회와 버전 등록에 쓰는 현재 행 */
export interface DocumentCurrent {
  id: number;
  publicId: string;
  docType: DocType;
  envelope: DocumentEnvelope;
  fileCiphertext: Buffer;
  currentVersion: number;
  sizeBytes: number;
  issuedOn: string | null;
  expiresOn: string | null;
  createdAt: number;
  /** updated_at, 없으면 created_at. 현재 버전이 등록된 시각이다. */
  updatedAt: number;
  /** 휴지통으로 옮긴 시각. null이면 휴지통 밖 */
  trashedAt: number | null;
}

interface CurrentRaw {
  id: number;
  public_id: string;
  document_type_code: DocType;
  file_ciphertext: Buffer;
  metadata_ciphertext: Buffer;
  current_version: number;
  size_bytes: number;
  issued_on: string | null;
  expires_on: string | null;
  created_at: number;
  updated_at: number | null;
  trashed_at: number | null;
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
    filter: { docType?: DocType; expiringBefore?: string; inTrash: boolean },
    after: { sortedAt: number; id: number } | null,
    limit: number,
  ): DocumentListRow[] {
    const where: string[] = [filter.inTrash ? "trashed_at IS NOT NULL" : "trashed_at IS NULL"];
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
                COALESCE(updated_at, created_at) AS sorted_at, trashed_at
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
      trashedAt: r.trashed_at,
    }));
  }

  /** 현재 행 하나(파일 암호문 포함). 없으면 null */
  findCurrent(publicId: string): DocumentCurrent | null {
    const r = this.db.conn
      .prepare(
        `SELECT id, public_id, document_type_code, file_ciphertext, metadata_ciphertext, current_version, size_bytes,
                issued_on, expires_on, created_at, updated_at, trashed_at
           FROM documents WHERE public_id = ?`,
      )
      .get(publicId) as CurrentRaw | undefined;
    if (!r) return null;
    return {
      id: r.id,
      publicId: r.public_id,
      docType: r.document_type_code,
      envelope: this.crypto.openJson<DocumentEnvelope>(
        r.metadata_ciphertext,
        documentAad(r.public_id, r.current_version, "metadata"),
      ),
      fileCiphertext: r.file_ciphertext,
      currentVersion: r.current_version,
      sizeBytes: r.size_bytes,
      issuedOn: r.issued_on,
      expiresOn: r.expires_on,
      createdAt: r.created_at,
      updatedAt: r.updated_at ?? r.created_at,
      trashedAt: r.trashed_at,
    };
  }

  /** 현재 파일을 열어 본다. 열리면 true */
  verifyFile(d: DocumentCurrent): boolean {
    try {
      this.crypto.open(d.fileCiphertext, documentAad(d.publicId, d.currentVersion, "file")).fill(0);
      return true;
    } catch {
      return false;
    }
  }

  /** 이전 버전들(version 오름차순). note는 각 버전의 metadata 봉투에서 읽는다. */
  findPreviousVersions(
    d: DocumentCurrent,
  ): { version: number; sizeBytes: number; note: string | null; createdAt: number }[] {
    const rows = this.db.conn
      .prepare(
        "SELECT version, metadata_ciphertext, size_bytes, created_at FROM document_versions WHERE document_id = ? ORDER BY version",
      )
      .all(d.id) as { version: number; metadata_ciphertext: Buffer; size_bytes: number; created_at: number }[];
    return rows.map((r) => ({
      version: r.version,
      sizeBytes: r.size_bytes,
      note: this.crypto.openJson<DocumentEnvelope>(
        r.metadata_ciphertext,
        documentAad(d.publicId, r.version, "metadata"),
      ).note,
      createdAt: r.created_at,
    }));
  }

  /** 현재 파일을 연다. 열리지 않으면 422 INTEGRITY_FAILED */
  openFile(d: DocumentCurrent): Buffer {
    return this.crypto.open(d.fileCiphertext, documentAad(d.publicId, d.currentVersion, "file"));
  }

  /** 이전 버전 하나의 파일과 봉투. 없으면 null. 열리지 않으면 422 INTEGRITY_FAILED */
  openPreviousVersion(d: DocumentCurrent, version: number): { content: Buffer; envelope: DocumentEnvelope } | null {
    const r = this.db.conn
      .prepare(
        "SELECT file_ciphertext, metadata_ciphertext FROM document_versions WHERE document_id = ? AND version = ?",
      )
      .get(d.id, version) as { file_ciphertext: Buffer; metadata_ciphertext: Buffer } | undefined;
    if (!r) return null;
    return {
      content: this.crypto.open(r.file_ciphertext, documentAad(d.publicId, version, "file")),
      envelope: this.crypto.openJson<DocumentEnvelope>(
        r.metadata_ciphertext,
        documentAad(d.publicId, version, "metadata"),
      ),
    };
  }

  /** 현재 파일의 HMAC 지문이 같은 문서(휴지통 밖). 없으면 null */
  findByHmac(hmac: Buffer): { publicId: string; version: number } | null {
    const row = this.db.conn
      .prepare(
        "SELECT public_id, current_version FROM documents WHERE content_hmac = ? AND trashed_at IS NULL ORDER BY id LIMIT 1",
      )
      .get(hmac) as { public_id: string; current_version: number } | undefined;
    return row ? { publicId: row.public_id, version: row.current_version } : null;
  }

  /**
   * 현재 행을 document_versions로 옮기고 새 파일로 바꾼다. Db.tx 안에서 부른다.
   * 옮기는 암호문은 AAD에 원래 버전이 들어 있어 다시 암호화하지 않는다.
   * 현재 버전이 expectedVersion이 아니면 아무것도 바꾸지 않고 false를 돌려준다.
   */
  replaceCurrent(documentId: number, expectedVersion: number, next: Omit<NewDocument, "docType">): boolean {
    const c = this.db.conn;
    const version = expectedVersion + 1;
    const file = this.crypto.seal(next.content, documentAad(next.publicId, version, "file"));
    const metadata = this.crypto.sealJson(next.envelope, documentAad(next.publicId, version, "metadata"));
    const moved = c
      .prepare(
        `INSERT INTO document_versions(document_id, version, file_ciphertext, metadata_ciphertext, content_hmac,
                                       size_bytes, issued_on, expires_on, created_at)
         SELECT id, current_version, file_ciphertext, metadata_ciphertext, content_hmac,
                size_bytes, issued_on, expires_on, COALESCE(updated_at, created_at)
           FROM documents WHERE id = ? AND current_version = ?`,
      )
      .run(documentId, expectedVersion);
    if (moved.changes !== 1) return false;
    c.prepare(
      `UPDATE documents
          SET file_ciphertext = ?, metadata_ciphertext = ?, issued_on = ?, expires_on = ?, current_version = ?,
              size_bytes = ?, content_hmac = ?, updated_at = ?
        WHERE id = ? AND current_version = ?`,
    ).run(
      file,
      metadata,
      next.issuedOn,
      next.expiresOn,
      version,
      next.content.length,
      next.contentHmac,
      next.now,
      documentId,
      expectedVersion,
    );
    return true;
  }

  /**
   * 이 문서 종류를 요구하는 양식으로 준비 상태 확인(D-02)을 실행한 분석의 public_id.
   * DocumentModule(D-02)이 생기면 그 Service 호출로 바꾼다. 지금은 읽기만 한다.
   */
  analysesRequiring(docType: DocType): string[] {
    const rows = this.db.conn
      .prepare(
        `SELECT DISTINCT a.id, a.public_id
           FROM preparation_checks pc
           JOIN analyses a ON a.id = pc.analysis_id
           JOIN form_requirements fr ON fr.template_id = pc.template_id
          WHERE fr.document_type_code = ?
          ORDER BY a.id`,
      )
      .all(docType) as { public_id: string }[];
    return rows.map((r) => r.public_id);
  }

  /** 이전 버전 행 수 */
  countPreviousVersions(documentId: number): number {
    return (
      this.db.conn.prepare("SELECT count(*) AS n FROM document_versions WHERE document_id = ?").get(documentId) as {
        n: number;
      }
    ).n;
  }

  /**
   * 이 문서를 고정한 승인으로 실행 중(RUNNING)인 작업이 있는지.
   * approval_resources에는 API ID(DOC_…)를 저장한다. ApprovalModule(E-01)이 생기면 Service 호출로 바꾼다.
   */
  isUsedByRunningOperation(apiId: string): boolean {
    return (
      this.db.conn
        .prepare(
          `SELECT 1 FROM operations o
             JOIN approval_resources r ON r.approval_id = o.approval_id
            WHERE r.resource_type = 'DOCUMENT' AND r.resource_id = ? AND o.status = 'RUNNING'
            LIMIT 1`,
        )
        .get(apiId) !== undefined
    );
  }

  /** 휴지통으로 옮기거나(시각) 꺼낸다(null). Db.tx 안에서 부른다. */
  setTrashedAt(documentId: number, trashedAt: number | null): void {
    this.db.conn.prepare("UPDATE documents SET trashed_at = ? WHERE id = ?").run(trashedAt, documentId);
  }

  /** 문서를 지운다. 이전 버전은 CASCADE로, 개인정보 출처는 SET NULL로 따라간다. */
  remove(documentId: number): void {
    this.db.conn.prepare("DELETE FROM documents WHERE id = ?").run(documentId);
  }

  /**
   * WAL에 남은 지운 페이지 조각을 줄이려고 체크포인트를 시도한다. 트랜잭션 밖에서 부른다.
   * 다른 연결이 읽는 중이면 다 못 비울 수 있어 결과를 따지지 않는다.
   */
  /** D-02: 한 종류의 문서를 발급일 내림차순(없으면 뒤), id 내림차순으로. 암호문은 열지 않는다. */
  listByType(
    docType: string,
  ): { publicId: string; version: number; issuedOn: string | null; expiresOn: string | null }[] {
    return this.db.conn
      .prepare(
        `SELECT public_id AS publicId, current_version AS version, issued_on AS issuedOn, expires_on AS expiresOn
           FROM documents WHERE document_type_code = ? AND trashed_at IS NULL ORDER BY issued_on IS NULL, issued_on DESC, id DESC`,
      )
      .all(docType) as { publicId: string; version: number; issuedOn: string | null; expiresOn: string | null }[];
  }

  /** 만료일이 until 이하인 문서 (만료 알림용). 종류 이름은 암호화하지 않은 document_types.label */
  expiringBy(until: string): { publicId: string; typeLabel: string; expiresOn: string }[] {
    return this.db.conn
      .prepare(
        `SELECT d.public_id AS publicId, t.label AS typeLabel, d.expires_on AS expiresOn
           FROM documents d JOIN document_types t ON t.code = d.document_type_code
          WHERE d.expires_on IS NOT NULL AND d.expires_on <= ? AND d.trashed_at IS NULL ORDER BY d.id`,
      )
      .all(until) as { publicId: string; typeLabel: string; expiresOn: string }[];
  }

  checkpoint(): void {
    this.db.conn.pragma("wal_checkpoint(TRUNCATE)");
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
