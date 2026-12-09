import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ApiError } from "../common/api-error.js";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { validateInto } from "../common/validators.js";
import { AfterCommit } from "../core/after-commit.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { ApprovalInvalidator } from "../approval/approval-invalidator.js";
import { AuditService } from "../audit/audit.service.js";
import { ProfileService } from "../profile/profile.service.js";
import { DocumentVaultRepository, type DocumentListRow } from "./document-vault.repository.js";
import type { AddVersionDto } from "./dto/add-version.dto.js";
import { DocumentMetadataDto } from "./dto/document-metadata.dto.js";
import type { FindDocumentsQuery } from "./dto/find-documents.query.js";
import type { FilePurpose } from "./dto/get-document-file.query.js";
import { cleanFileName, detectFileType, MIME_TYPES } from "./file-type.js";
import type {
  AddVersionResponse,
  CreateDocumentResult,
  DeleteDocumentResponse,
  CreateDocumentsResponse,
  DocumentDetailResponse,
  DocumentListItem,
  DocumentListResponse,
  RestoreDocumentResponse,
  TrashDocumentResponse,
} from "./responses.js";

/** multer가 준 파일에서 쓰는 값만 */
export interface IncomingFile {
  originalname: string;
  buffer: Buffer;
}

/** B-09가 내려줄 파일 */
export interface DocumentFile {
  content: Buffer;
  fileName: string;
  mimeType: string;
  version: number;
}

/** keyword 검색 때 한 번에 읽어 여는 행 수 */
const KEYWORD_BATCH = 100;

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

const staleVersion = (): ApiError =>
  new ApiError(409, "STALE_VERSION", "문서가 이미 새 버전으로 바뀌었습니다. 다시 조회해 주세요.");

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
    @Inject(ProfileService) private readonly profile: ProfileService,
    @Inject(ApprovalInvalidator) private readonly invalidator: ApprovalInvalidator,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** B-05 보관 문서 목록 조회 */
  find(q: FindDocumentsQuery): DocumentListResponse {
    // 커서는 limit·cursor를 뺀 조건에 묶인다.
    const filter = {
      docType: q.docType ?? null,
      keyword: q.keyword ?? null,
      expiringBefore: q.expiringBefore ?? null,
      inTrash: q.inTrash,
    };
    let after: { sortedAt: number; id: number } | null = null;
    if (q.cursor) {
      const [sortedAt, id] = decodeCursor(q.cursor, filter, ["number", "number"]) as [number, number];
      after = { sortedAt, id };
    }
    const sqlFilter = { docType: q.docType, expiringBefore: q.expiringBefore, inTrash: q.inTrash };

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

  /** E-01 승인 요약: 문서 제목과 현재 버전. 없거나 휴지통에 있으면 null */
  versionOf(documentId: string): { documentId: string; title: string; version: number } | null {
    const d = this.repo.findCurrent(fromApiId("DOC", documentId));
    if (!d || d.trashedAt !== null) return null;
    return { documentId: toApiId("DOC", d.publicId), title: d.envelope.title, version: d.currentVersion };
  }

  /** B-06 보관 문서 상세 조회. 파일 무결성 실패는 예외가 아니라 integrity 값으로 알린다. */
  get(documentId: string, verify: boolean): DocumentDetailResponse {
    const uuid = fromApiId("DOC", documentId);
    const d = this.repo.findCurrent(uuid);
    if (!d) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
    const versions = [
      ...this.repo.findPreviousVersions(d),
      { version: d.currentVersion, sizeBytes: d.sizeBytes, note: d.envelope.note, createdAt: d.updatedAt },
    ];
    return {
      documentId: toApiId("DOC", d.publicId),
      title: d.envelope.title,
      docType: d.docType,
      fileName: d.envelope.fileName,
      mimeType: d.envelope.mimeType,
      currentVersion: d.currentVersion,
      issuedAt: d.issuedOn,
      expiresAt: d.expiresOn,
      tags: d.envelope.tags,
      integrity: !verify ? "NOT_CHECKED" : this.repo.verifyFile(d) ? "OK" : "FAILED",
      versions: versions.map((v) => ({ ...v, createdAt: toIsoSeconds(v.createdAt) })),
      linkedProfileFieldIds: this.profile.fieldIdsBySourceDocument(d.publicId),
      createdAt: toIsoSeconds(d.createdAt),
      updatedAt: toIsoSeconds(d.updatedAt),
      trashedAt: d.trashedAt === null ? null : toIsoSeconds(d.trashedAt),
    };
  }

  /**
   * B-09 보관 문서 파일 받기. version이 없으면 현재 버전.
   * 내보내기(EXPORT)는 보관함 밖에 평문 사본이 생기므로 기록을 남긴다. 파일 이름·내용은 기록하지 않는다.
   */
  file(documentId: string, version: number | undefined, purpose: FilePurpose): DocumentFile {
    const d = this.repo.findCurrent(fromApiId("DOC", documentId));
    if (!d) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
    const wanted = version ?? d.currentVersion;
    let file: DocumentFile;
    if (wanted === d.currentVersion) {
      file = {
        content: this.repo.openFile(d),
        fileName: d.envelope.fileName,
        mimeType: d.envelope.mimeType,
        version: wanted,
      };
    } else {
      const old = wanted < d.currentVersion ? this.repo.openPreviousVersion(d, wanted) : null;
      if (!old) throw new ApiError(404, "NOT_FOUND", "요청한 버전을 찾을 수 없습니다.");
      file = {
        content: old.content,
        fileName: old.envelope.fileName,
        mimeType: old.envelope.mimeType,
        version: wanted,
      };
    }
    if (purpose === "EXPORT") {
      this.db.tx(() =>
        this.audit.write({
          actor: "USER",
          channel: "HTTP",
          action: "DOCUMENT_EXPORTED",
          result: "SUCCEEDED",
          targetType: "DOCUMENT",
          targetId: toApiId("DOC", d.publicId),
        }),
      );
    }
    return file;
  }

  /** B-07 보관 문서 새 버전 등록. 이전 버전은 암호문 그대로 document_versions로 옮긴다. */
  addVersion(documentId: string, file: IncomingFile | undefined, dto: AddVersionDto): AddVersionResponse {
    if (!file) throw badRequest("파일을 보내 주세요.", ["file"]);
    if (dto.issuedAt && dto.expiresAt && dto.issuedAt > dto.expiresAt)
      throw badRequest("발급일이 만료일보다 늦습니다.", ["expiresAt"]);
    const uuid = fromApiId("DOC", documentId);
    const fileName = cleanFileName(file.originalname);
    const type = detectFileType(file.buffer, fileName);
    if (!type) throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "지원하지 않는 파일 형식입니다.");
    const contentHmac = this.crypto.hmac(file.buffer, "document");

    const result = this.db.tx(() => {
      const current = this.repo.findCurrent(uuid);
      if (!current) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
      if (current.currentVersion !== dto.currentVersion) throw staleVersion();
      if (current.trashedAt !== null)
        throw new ApiError(409, "DOCUMENT_IN_TRASH", "휴지통에 있는 문서입니다. 먼저 복원해 주세요.");
      const replaced = this.repo.replaceCurrent(current.id, current.currentVersion, {
        publicId: uuid,
        content: file.buffer,
        // 제목·태그는 이어받고 파일 정보와 메모는 새 버전 것으로 바꾼다.
        envelope: {
          fileName,
          mimeType: MIME_TYPES[type],
          title: current.envelope.title,
          tags: current.envelope.tags,
          note: dto.note ?? null,
        },
        contentHmac,
        // 보내지 않은 날짜는 null로 둔다. 새 파일에 옛 날짜가 남지 않게 한다.
        issuedOn: dto.issuedAt ?? null,
        expiresOn: dto.expiresAt ?? null,
        now: this.clock.now(),
      });
      if (!replaced) throw staleVersion();
      return {
        documentId: toApiId("DOC", uuid),
        version: current.currentVersion + 1,
        previousVersion: current.currentVersion,
        invalidatedApprovals: this.invalidator.invalidate("DOCUMENT", toApiId("DOC", uuid)),
        affectedAnalyses: this.repo.analysesRequiring(current.docType).map((id) => toApiId("ANL", id)),
      };
    });
    this.afterCommit.run("recheckOpen");
    return result;
  }

  /**
   * B-08 보관 문서 삭제. secure_delete가 켜져 있어 지운 페이지를 0으로 덮고,
   * 커밋 뒤 WAL 체크포인트를 시도한다. SSD·백업에 남은 흔적까지 없앤다고 보장하지 않는다.
   */
  remove(documentId: string, currentVersion: number): DeleteDocumentResponse {
    const uuid = fromApiId("DOC", documentId);
    const apiId = toApiId("DOC", uuid);
    const result = this.db.tx(() => {
      const current = this.repo.findCurrent(uuid);
      if (!current) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
      if (current.currentVersion !== currentVersion) throw staleVersion();
      if (this.repo.isUsedByRunningOperation(apiId))
        throw new ApiError(409, "DOCUMENT_IN_USE", "실행 중인 작업에서 사용 중인 문서입니다.");
      const deletedVersions = this.repo.countPreviousVersions(current.id) + 1;
      const invalidatedApprovals = this.invalidator.invalidate("DOCUMENT", apiId);
      this.repo.remove(current.id);
      return { documentId: apiId, deleted: true, deletedVersions, invalidatedApprovals };
    });
    try {
      this.repo.checkpoint();
    } catch {
      // 체크포인트는 흔적을 줄이려는 시도일 뿐이다. 실패해도 삭제는 끝났다.
    }
    this.afterCommit.run("recheckOpen");
    return result;
  }

  /**
   * B-10 휴지통으로 옮기기. 파일은 그대로 두고 trashed_at만 적는다.
   * 이미 휴지통이면 처음 시각을 돌려준다. 이 문서를 고정한 승인은 같은 트랜잭션에서 무효로 한다.
   */
  trash(documentId: string, currentVersion: number): TrashDocumentResponse {
    const uuid = fromApiId("DOC", documentId);
    const apiId = toApiId("DOC", uuid);
    const result = this.db.tx(() => {
      const current = this.repo.findCurrent(uuid);
      if (!current) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
      if (current.currentVersion !== currentVersion) throw staleVersion();
      if (current.trashedAt !== null)
        return {
          documentId: apiId,
          trashedAt: toIsoSeconds(current.trashedAt),
          invalidatedApprovals: [],
          changed: false,
        };
      if (this.repo.isUsedByRunningOperation(apiId))
        throw new ApiError(409, "DOCUMENT_IN_USE", "실행 중인 작업에서 사용 중인 문서입니다.");
      const now = this.clock.now();
      const invalidatedApprovals = this.invalidator.invalidate("DOCUMENT", apiId);
      this.repo.setTrashedAt(current.id, now);
      return { documentId: apiId, trashedAt: toIsoSeconds(now), invalidatedApprovals, changed: true };
    });
    if (result.changed) this.afterCommit.run("recheckOpen");
    const { changed: _changed, ...body } = result;
    return body;
  }

  /** B-11 휴지통에서 복원. 휴지통 밖이면 바꾸지 않는다. 무효가 된 승인은 되살리지 않는다. */
  restore(documentId: string, currentVersion: number): RestoreDocumentResponse {
    const uuid = fromApiId("DOC", documentId);
    const changed = this.db.tx(() => {
      const current = this.repo.findCurrent(uuid);
      if (!current) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
      if (current.currentVersion !== currentVersion) throw staleVersion();
      if (current.trashedAt === null) return false;
      this.repo.setTrashedAt(current.id, null);
      return true;
    });
    if (changed) this.afterCommit.run("recheckOpen");
    return { documentId: toApiId("DOC", uuid), restored: true };
  }

  /** multipart의 metadata 문자열을 읽어 파일 수와 맞추고 항목마다 검증한다. */
  /** D-02: 한 종류의 문서(발급일 내림차순, id 내림차순). 값은 열지 않는다. */
  documentsOfType(
    docType: string,
  ): { documentId: string; version: number; issuedOn: string | null; expiresOn: string | null }[] {
    return this.repo
      .listByType(docType)
      .map(({ publicId, ...rest }) => ({ documentId: toApiId("DOC", publicId), ...rest }));
  }

  /** D-02: 휴지통 밖이고 현재 버전의 메타데이터와 파일 암호문이 모두 열리는지. 예외를 던지지 않는다. */
  canOpen(documentId: string): boolean {
    try {
      const d = this.repo.findCurrent(fromApiId("DOC", documentId));
      return d !== null && d.trashedAt === null && this.repo.verifyFile(d);
    } catch {
      return false;
    }
  }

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
      trashedAt: r.trashedAt === null ? null : toIsoSeconds(r.trashedAt),
    };
  }
}
