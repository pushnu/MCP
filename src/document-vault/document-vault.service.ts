import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ApiError } from "../common/api-error.js";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { toApiId } from "../common/ids.js";
import { validateInto } from "../common/validators.js";
import { AfterCommit } from "../core/after-commit.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { DocumentVaultRepository, type DocumentListRow } from "./document-vault.repository.js";
import { DocumentMetadataDto } from "./dto/document-metadata.dto.js";
import type { FindDocumentsQuery } from "./dto/find-documents.query.js";
import { cleanFileName, detectFileType, MIME_TYPES } from "./file-type.js";
import type {
  CreateDocumentResult,
  CreateDocumentsResponse,
  DocumentListItem,
  DocumentListResponse,
} from "./responses.js";

/** multer가 준 파일에서 쓰는 값만 */
export interface IncomingFile {
  originalname: string;
  buffer: Buffer;
}

/** keyword 검색 때 한 번에 읽어 여는 행 수 */
const KEYWORD_BATCH = 100;

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

const badRequest = (message: string, fields?: string[]): ApiError =>
  new ApiError(400, "VALIDATION_ERROR", message, fields ? { fields } : undefined);

@Injectable()
export class DocumentVaultService {
  constructor(
    @Inject(DocumentVaultRepository) private readonly repo: DocumentVaultRepository,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
    @Inject(AfterCommit) private readonly afterCommit: AfterCommit,
  ) {}

  /** B-05 보관 문서 목록 조회 */
  find(q: FindDocumentsQuery): DocumentListResponse {
    // 커서는 limit·cursor를 뺀 조건에 묶인다.
    const filter = { docType: q.docType ?? null, keyword: q.keyword ?? null, expiringBefore: q.expiringBefore ?? null };
    let after: { sortedAt: number; id: number } | null = null;
    if (q.cursor) {
      const [sortedAt, id] = decodeCursor(q.cursor, filter, ["number", "number"]) as [number, number];
      after = { sortedAt, id };
    }
    const sqlFilter = { docType: q.docType, expiringBefore: q.expiringBefore };

    // 한 개 더 읽어 다음 페이지가 있는지 안다.
    let rows: DocumentListRow[];
    if (!q.keyword) {
      rows = this.repo.findPage(sqlFilter, after, q.limit + 1);
    } else {
      // 제목·태그는 암호화되어 SQL로 찾을 수 없다. limit+1개가 찰 때까지 묶음으로 읽어 연다.
      const needle = q.keyword.toLowerCase();
      const matches = (r: DocumentListRow): boolean =>
        r.envelope.title.toLowerCase().includes(needle) ||
        r.envelope.tags.some((tag) => tag.toLowerCase().includes(needle));
      rows = [];
      let pos = after;
      for (;;) {
        const batch = this.repo.findPage(sqlFilter, pos, KEYWORD_BATCH);
        for (const r of batch) if (matches(r) && rows.length <= q.limit) rows.push(r);
        if (rows.length > q.limit || batch.length < KEYWORD_BATCH) break;
        const last = batch[batch.length - 1]!;
        pos = { sortedAt: last.sortedAt, id: last.id };
      }
    }

    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => this.toListItem(r)),
      nextCursor: rows.length > q.limit && last ? encodeCursor([last.sortedAt, last.id], filter) : null,
    };
  }

  /** multipart의 metadata 문자열을 읽어 파일 수와 맞추고 항목마다 검증한다. */
  parseMetadata(raw: string, fileCount: number): DocumentMetadataDto[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw badRequest("metadata가 JSON 형식이 아닙니다.", ["metadata"]);
    }
    if (!Array.isArray(parsed)) throw badRequest("metadata는 배열이어야 합니다.", ["metadata"]);
    if (parsed.length !== fileCount) throw badRequest("metadata 개수가 파일 개수와 다릅니다.");
    return parsed.map((item: unknown) => {
      const dto = validateInto(DocumentMetadataDto, item);
      if (dto.issuedAt && dto.expiresAt && dto.issuedAt > dto.expiresAt)
        throw badRequest("발급일이 만료일보다 늦습니다.", ["expiresAt"]);
      return dto;
    });
  }

  /** B-04 개인정보 파일 일괄 등록. 파일마다 별도 트랜잭션으로 저장한다. */
  createMany(files: IncomingFile[], metadata: DocumentMetadataDto[]): CreateDocumentsResponse {
    if (files.length === 0) throw badRequest("파일을 하나 이상 보내 주세요.", ["files"]);
    if (files.length !== metadata.length) throw badRequest("metadata 개수가 파일 개수와 다릅니다.");

    const results = files.map((file, index) => this.createOne(file, metadata[index]!, index));
    const storedCount = results.filter((r) => r.status === "STORED").length;
    // 첨부 누락 알림은 커밋 뒤에 다시 계산한다(DocumentModule이 등록한다).
    if (storedCount > 0) this.afterCommit.run("recheckOpen");
    return { results, storedCount, failedCount: results.length - storedCount };
  }

  private createOne(file: IncomingFile, meta: DocumentMetadataDto, index: number): CreateDocumentResult {
    const fileName = cleanFileName(file.originalname);
    const type = detectFileType(file.buffer, fileName);
    if (!type)
      return {
        index,
        fileName,
        status: "FAILED",
        documentId: null,
        version: null,
        duplicateOf: null,
        error: { code: "UNSUPPORTED_FILE_TYPE", message: "지원하지 않는 파일 형식입니다." },
      };

    // 평문 해시 대신 키를 쓴 HMAC으로 같은 파일을 찾는다.
    const contentHmac = this.crypto.hmac(file.buffer, "document");
    return this.db.tx(() => {
      const existing = this.repo.findByHmac(contentHmac);
      if (existing) {
        const id = toApiId("DOC", existing.publicId);
        return {
          index,
          fileName,
          status: "STORED",
          documentId: id,
          version: existing.version,
          duplicateOf: id,
          error: null,
        };
      }
      const publicId = randomUUID();
      this.repo.insert({
        publicId,
        docType: meta.docType,
        content: file.buffer,
        envelope: { fileName, mimeType: MIME_TYPES[type], title: meta.title, tags: meta.tags ?? [], note: null },
        contentHmac,
        issuedOn: meta.issuedAt ?? null,
        expiresOn: meta.expiresAt ?? null,
        now: this.clock.now(),
      });
      return {
        index,
        fileName,
        status: "STORED",
        documentId: toApiId("DOC", publicId),
        version: 1,
        duplicateOf: null,
        error: null,
      };
    });
  }

  private toListItem(r: DocumentListRow): DocumentListItem {
    return {
      documentId: toApiId("DOC", r.publicId),
      title: r.envelope.title,
      docType: r.docType,
      fileName: r.envelope.fileName,
      mimeType: r.envelope.mimeType,
      currentVersion: r.currentVersion,
      sizeBytes: r.sizeBytes,
      issuedAt: r.issuedOn,
      expiresAt: r.expiresOn,
      tags: r.envelope.tags,
      updatedAt: toIsoSeconds(r.sortedAt),
    };
  }
}
