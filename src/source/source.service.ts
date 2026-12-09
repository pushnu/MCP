import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { cleanFileName } from "../document-vault/file-type.js";
import { normalizeText, splitBlocks } from "./block-splitter.js";
import type { CreateSourceDto } from "./dto/create-source.dto.js";
import type { CreateSourceResponse } from "./responses.js";
import { SourceRepository, type SourceEnvelope, type SourceRecord, type SourceType } from "./source.repository.js";
import { detectSourceFileType, extractText, SOURCE_MIME_TYPES, type ExtractedAttachment } from "./text-extractor.js";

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
}

const badRequest = (message: string, fields?: string[]): ApiError =>
  new ApiError(400, "VALIDATION_ERROR", message, fields ? { fields } : undefined);

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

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
    };
    return this.db.tx(() => {
      const existing = this.repo.findByContentHmac(contentHmac);
      if (existing) return { source: existing, alreadyExists: true };
      const source = this.repo.insert({
        sourceType: input.sourceType,
        envelope,
        contentHmac,
        blocks,
        attachments: input.attachments,
        now: this.clock.now(),
      });
      return { source, alreadyExists: false };
    });
  }
}
