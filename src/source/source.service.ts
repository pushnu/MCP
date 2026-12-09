import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { cleanFileName } from "../document-vault/file-type.js";
import { normalizeText, splitBlocks } from "./block-splitter.js";
import type { CreateSourceDto } from "./dto/create-source.dto.js";
import type { CreateSourceResponse, SourceDetailResponse } from "./responses.js";
import {
  INTERNAL_SOURCE_TYPES,
  SourceRepository,
  type SourceAttachmentRow,
  type SourceEnvelope,
  type SourceRecord,
  type SourceType,
} from "./source.repository.js";
import { detectSourceFileType, extractText, SOURCE_MIME_TYPES, type ExtractedAttachment } from "./text-extractor.js";

/** sources.external_id_hmac(Gmail 메일 ID)의 HMAC 용도 */
export const GMAIL_MESSAGE_HMAC = "gmail-message";
/** sources.thread_hmac(Gmail 스레드 ID)의 HMAC 용도 */
export const GMAIL_THREAD_HMAC = "gmail-thread";

/** 출처 본문의 최대 글자 수 */
export const MAX_SOURCE_CHARS = 100_000;

/** multer가 준 파일에서 쓰는 값만 */
export interface IncomingSourceFile {
  originalname: string;
  buffer: Buffer;
}

export interface RegisterSourceInput {
  sourceType: SourceType;
  title: string;
  /** 정규화하기 전 본문 */
  text: string;
  sender: string | null;
  receivedAt: string | null;
  fileName: string | null;
  mimeType: string | null;
  attachments: ExtractedAttachment[];
  /** Gmail에서 가져온 메일(F-06) */
  gmail?: { messageId: string; threadId: string };
}

const badRequest = (message: string, fields?: string[]): ApiError =>
  new ApiError(400, "VALIDATION_ERROR", message, fields ? { fields } : undefined);

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/**
 * 저장한 보낸 사람 글을 {name, email}로 나눈다.
 * "이름 <주소>", 주소만, 이름만을 받는다. 나눌 수 없으면 글 전체를 이름으로 본다.
 */
export function parseSender(raw: string | null): { name: string | null; email: string | null } | null {
  if (raw === null) return null;
  const angle = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(raw);
  if (angle) {
    const name = angle[1]!.replace(/^"(.*)"$/, "$1").trim();
    return { name: name === "" ? null : name, email: angle[2]! };
  }
  if (/^[^\s@<>]+@[^\s@<>]+$/.test(raw)) return { name: null, email: raw };
  return { name: raw, email: null };
}

/** 문자 수는 코드 포인트로 센다. 검증기(@Length)와 같은 기준이다. */
const charCount = (text: string): number => Array.from(text).length;

@Injectable()
export class SourceService {
  constructor(
    @Inject(SourceRepository) private readonly repo: SourceRepository,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** C-01 메일·공지 출처 등록. 같은 본문이 이미 있으면 저장하지 않고 alreadyExists=true */
  async create(dto: CreateSourceDto, file: IncomingSourceFile | undefined): Promise<CreateSourceResponse> {
    const isFile = dto.sourceType.endsWith("_FILE");
    let text: string;
    let fileName: string | null = null;
    let mimeType: string | null = null;
    let attachments: ExtractedAttachment[] = [];
    if (isFile) {
      if (!file) throw badRequest("원문 파일을 보내 주세요.", ["file"]);
      if (dto.text !== undefined) throw badRequest("파일로 등록할 때는 text를 보내지 않습니다.", ["text"]);
      fileName = cleanFileName(file.originalname);
      const type = detectSourceFileType(file.buffer, fileName);
      if (!type) throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "지원하지 않는 파일 형식입니다.");
      const extracted = await extractText(file.buffer, type);
      if (!extracted) throw badRequest("파일에서 글을 읽지 못했습니다.", ["file"]);
      ({ text, attachments } = extracted);
      mimeType = SOURCE_MIME_TYPES[type];
    } else {
      if (file) throw badRequest("본문으로 등록할 때는 파일을 보내지 않습니다.", ["file"]);
      text = dto.text ?? "";
    }

    const { source, alreadyExists } = this.register({
      sourceType: dto.sourceType,
      title: dto.title,
      text,
      sender: dto.sender ?? null,
      receivedAt: dto.receivedAt ?? null,
      fileName,
      mimeType,
      attachments,
    });
    return {
      sourceId: toApiId("SRC", source.publicId),
      sourceType: source.sourceType,
      title: source.envelope.title,
      blockCount: source.blockCount,
      contentHash: `hmac:${source.contentHmac.toString("hex")}`,
      alreadyExists,
      createdAt: toIsoSeconds(source.createdAt),
    };
  }

  /** C-02 출처 상세 조회. 일정 수집 내부용 출처(ICS·GOOGLE_CALENDAR)는 404 */
  get(sourceId: string): SourceDetailResponse {
    const source = this.repo.findByPublicId(fromApiId("SRC", sourceId));
    if (!source || INTERNAL_SOURCE_TYPES.includes(source.sourceType))
      throw new ApiError(404, "NOT_FOUND", "출처를 찾을 수 없습니다.");
    const e = source.envelope;
    return {
      sourceId: toApiId("SRC", source.publicId),
      sourceType: source.sourceType,
      title: e.title,
      sender: parseSender(e.sender),
      receivedAt: e.receivedAt,
      blocks: this.repo.findBlocks(source).map((b) => ({ blockId: b.blockKey, order: b.ordinal, text: b.text })),
      attachments: this.repo.findAttachments(source.id).map((a) => ({
        attachmentId: toApiId("ATT", a.publicId),
        fileName: a.fileName,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        imported: a.imported,
      })),
      gmail: source.sourceType === "MAIL_GMAIL" ? (e.gmail ?? null) : null,
      contentHash: `hmac:${source.contentHmac.toString("hex")}`,
      analysisIds: this.repo.findAnalysisIds(source.id).map((id) => toApiId("ANL", id)),
      createdAt: toIsoSeconds(source.createdAt),
    };
  }

  /**
   * C-03: 분석에 보낼 수 있는 블록(복호화)과 첨부 수. 일정 수집 내부용 출처는 404
   * 반환 값의 sourceUuid는 sources.public_id다.
   */
  blocksForAnalysis(sourceId: string): {
    sourceUuid: string;
    sourceRowId: number;
    blocks: { blockKey: string; role: string; text: string }[];
    attachmentCount: number;
  } {
    const source = this.repo.findByPublicId(fromApiId("SRC", sourceId));
    if (!source || INTERNAL_SOURCE_TYPES.includes(source.sourceType))
      throw new ApiError(404, "NOT_FOUND", "출처를 찾을 수 없습니다.");
    return {
      sourceUuid: source.publicId,
      sourceRowId: source.id,
      blocks: this.repo.findBlocks(source).map((b) => ({ blockKey: b.blockKey, role: b.role, text: b.text })),
      attachmentCount: this.repo.countAttachments(source.id),
    };
  }

  /** C-04: 출처의 일정 수집 연결(calendar_sources.id)과 Gmail 스레드 HMAC */
  calendarLink(sourceRowId: number): { calendarSourceId: number; threadHmac: Buffer | null } {
    return this.repo.calendarLink(sourceRowId);
  }

  /** C-04: 같은 Gmail 스레드에 속한 출처들의 calendar_sources.id */
  calendarSourceIdsInThread(threadHmac: Buffer): number[] {
    return this.repo.calendarSourceIdsInThread(threadHmac);
  }

  /** F-05: Gmail 메일 ID로 이미 가져온 출처 ID(SRC_…). 없으면 null */
  importedGmailSourceId(messageId: string): string | null {
    const publicId = this.repo.publicIdByExternalHmac(this.crypto.hmac(messageId, GMAIL_MESSAGE_HMAC));
    return publicId === null ? null : toApiId("SRC", publicId);
  }

  /** F-06: Gmail 메일 ID로 이미 가져온 출처. 없으면 null */
  findGmailSource(messageId: string): SourceRecord | null {
    return this.repo.findByExternalHmac(this.crypto.hmac(messageId, GMAIL_MESSAGE_HMAC));
  }

  /** F-06: 출처의 첨부 목록(파트 번호 포함). 내용은 읽지 않는다. */
  attachmentsOf(sourceRowId: number): SourceAttachmentRow[] {
    return this.repo.findAttachments(sourceRowId);
  }

  /** F-06: 내려받은 첨부 내용을 한 트랜잭션에 저장한다. */
  storeAttachmentContents(items: { publicId: string; content: Buffer }[]): void {
    const now = this.clock.now();
    this.db.tx(() => {
      for (const item of items) this.repo.saveAttachmentContent(item.publicId, item.content, now);
    });
  }

  /**
   * G-01·G-02: 일정 수집용 출처(calendar_sources 하나에 sources 행 하나). Db.tx 안에서 부른다.
   * 출처 API(C-02)로는 보이지 않는다.
   */
  ensureCalendarSource(input: {
    sourceType: "ICS" | "GOOGLE_CALENDAR";
    sourceKey: string;
    title: string;
    calendarUrl: string | null;
  }): { sourceId: string; sourceRowId: number; calendarSourceId: number } {
    const kind = input.sourceType === "ICS" ? "ics" : "api";
    const r = this.repo.ensureCalendarSource({
      sourceType: input.sourceType,
      kind,
      sourceKey: input.sourceKey,
      contentHmac: this.crypto.hmac(`${kind}|${input.sourceKey}`, "calendar-source"),
      envelope: {
        title: input.title,
        sender: null,
        receivedAt: null,
        fileName: null,
        mimeType: null,
        calendarUrl: input.calendarUrl,
      },
      now: this.clock.now(),
    });
    return { sourceId: toApiId("SRC", r.publicId), sourceRowId: r.sourceRowId, calendarSourceId: r.calendarSourceId };
  }

  /**
   * G-01: 메일 출처의 첨부 내용. 출처·첨부가 없거나 이 출처의 첨부가 아니면 404,
   * 아직 가져오지 않은 첨부는 400(F-06으로 먼저 가져온다).
   */
  attachmentFile(sourceId: string, attachmentId: string): { fileName: string; mimeType: string; content: Buffer } {
    const source = this.repo.findByPublicId(fromApiId("SRC", sourceId));
    if (!source || INTERNAL_SOURCE_TYPES.includes(source.sourceType))
      throw new ApiError(404, "NOT_FOUND", "출처를 찾을 수 없습니다.");
    const uuid = fromApiId("ATT", attachmentId);
    const attachment = this.repo.findAttachments(source.id).find((a) => a.publicId === uuid);
    if (!attachment) throw new ApiError(404, "NOT_FOUND", "첨부를 찾을 수 없습니다.");
    const content = this.repo.attachmentContent(uuid);
    if (!content) throw badRequest("첨부를 먼저 가져와 주세요.", ["attachmentId"]);
    return { fileName: attachment.fileName, mimeType: attachment.mimeType, content };
  }

  /** C-05: 출처 public_id와 본문 지문 */
  contentHash(sourceRowId: number): { sourceUuid: string; contentHash: string } {
    const r = this.repo.identity(sourceRowId);
    return { sourceUuid: r.publicId, contentHash: `hmac:${r.contentHmac.toString("hex")}` };
  }

  /**
   * 본문을 정규화해 블록으로 나누고 저장한다. 메일 가져오기(F-06)도 이 메서드를 쓴다.
   * 정규화한 본문의 HMAC이 같은 출처가 있으면 그 출처를 돌려준다.
   */
  register(input: RegisterSourceInput): { source: SourceRecord; alreadyExists: boolean } {
    const normalized = normalizeText(input.text);
    const field = input.fileName === null ? "text" : "file";
    if (normalized === "") throw badRequest("본문이 비어 있습니다.", [field]);
    if (charCount(normalized) > MAX_SOURCE_CHARS) throw badRequest("본문은 100,000자까지 받을 수 있습니다.", [field]);

    const contentHmac = this.crypto.hmac(normalized, "source");
    const blocks = splitBlocks(normalized);
    const envelope: SourceEnvelope = {
      title: input.title,
      sender: input.sender,
      receivedAt: input.receivedAt,
      fileName: input.fileName,
      mimeType: input.mimeType,
      ...(input.gmail ? { gmail: input.gmail } : {}),
    };
    const gmail = input.gmail && {
      externalIdHmac: this.crypto.hmac(input.gmail.messageId, GMAIL_MESSAGE_HMAC),
      threadHmac: this.crypto.hmac(input.gmail.threadId, GMAIL_THREAD_HMAC),
    };
    return this.db.tx(() => {
      // 같은 메일을 동시에 가져와도 출처는 하나다.
      const sameMail = gmail ? this.repo.findByExternalHmac(gmail.externalIdHmac) : null;
      if (sameMail) return { source: sameMail, alreadyExists: true };
      const existing = this.repo.findByContentHmac(contentHmac);
      if (existing) return { source: existing, alreadyExists: true };
      const source = this.repo.insert({
        sourceType: input.sourceType,
        envelope,
        contentHmac,
        blocks,
        attachments: input.attachments,
        now: this.clock.now(),
        ...(gmail ? { gmail } : {}),
      });
      return { source, alreadyExists: false };
    });
  }
}
