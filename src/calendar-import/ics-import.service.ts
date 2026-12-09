import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../core/clock.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { addDays, isRealDate, localDate, systemTimeZone } from "../calendar/time.js";
import { SourceService } from "../source/source.service.js";
import type { ImportIcsDto } from "./dto/import-ics.dto.js";
import { IcsParseError, IcsParser, type DateRange } from "./ics-parser.js";
import { ImportIngest } from "./import-ingest.js";
import type { ImportResponse } from "./responses.js";
import { SafeFetch, tooLarge } from "./safe-fetch.js";

/** ICS 파일·URL 응답의 최대 크기(압축 해제 뒤) */
export const MAX_ICS_BYTES = 5 * 1024 * 1024;
const URL_TIMEOUT_MS = 10_000;
/** 기본 기간: 오늘부터 90일, 최대 366일 */
const DEFAULT_RANGE_DAYS = 90;
const MAX_RANGE_DAYS = 366;
/** 캘린더 식별자가 없는 파일·첨부가 함께 쓰는 출처 키 */
const SHARED_FILE_KEY = "ics-file";

export interface IcsInput {
  dto: ImportIcsDto;
  file: { originalname: string; mimetype: string; buffer: Buffer } | undefined;
}

const invalid = (message: string, fields?: string[]): ApiError =>
  new ApiError(400, "VALIDATION_ERROR", message, fields ? { fields } : undefined);

const daysBetween = (a: string, b: string): number =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

@Injectable()
export class IcsImportService {
  private readonly parser = new IcsParser();

  constructor(
    @Inject(SafeFetch) private readonly fetcher: SafeFetch,
    @Inject(SourceService) private readonly sources: SourceService,
    @Inject(ImportIngest) private readonly ingest: ImportIngest,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** G-01 ICS 일정 수집. 파일·URL·메일 첨부 중 하나만 받는다. */
  async import(input: IcsInput): Promise<ImportResponse> {
    const { dto, file } = input;
    const url = dto.url ?? null;
    const sourceId = dto.sourceId ?? null;
    const attachmentId = dto.attachmentId ?? null;
    if (attachmentId !== null && sourceId === null)
      throw invalid("attachmentId는 sourceId와 함께 보내 주세요.", ["sourceId"]);
    const ways = [file !== undefined, url !== null, sourceId !== null].filter(Boolean).length;
    if (ways !== 1) throw invalid("파일, url, 메일 첨부 중 하나만 보내 주세요.");
    const range = this.range(dto);
    const defaultTimeZone = dto.defaultTimeZone ?? null;

    let bytes: Buffer;
    let origin: ImportResponse["origin"];
    if (file) {
      if (!looksLikeIcsFile(file.originalname, file.mimetype, file.buffer)) {
        throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "ICS 파일만 받을 수 있습니다.");
      }
      bytes = file.buffer;
      origin = "ICS_FILE";
    } else if (url !== null) {
      bytes = await this.fetcher.get(
        url,
        { maxBytes: MAX_ICS_BYTES, timeoutMs: URL_TIMEOUT_MS },
        new AbortController().signal,
      );
      origin = "ICS_URL";
    } else {
      const attachment = this.sources.attachmentFile(sourceId!, attachmentId ?? "");
      if (attachment.content.length > MAX_ICS_BYTES) throw tooLarge();
      bytes = attachment.content;
      origin = "MAIL_ATTACHMENT";
    }

    let parsed;
    try {
      parsed = this.parser.parse(decodeIcs(bytes), range, defaultTimeZone, systemTimeZone());
    } catch (e) {
      if (e instanceof IcsParseError) throw new ApiError(422, "ICS_PARSE_FAILED", "ICS 파일을 해석하지 못했습니다.");
      throw e;
    }

    // 출처 키: URL은 URL의 HMAC, 파일·첨부는 캘린더 식별자의 HMAC(없으면 공용 키)
    const sourceKey =
      url !== null
        ? this.crypto.hmac(url, "ics-url").toString("hex")
        : parsed.calendarId === null
          ? SHARED_FILE_KEY
          : this.crypto.hmac(parsed.calendarId, "ics-calendar").toString("hex");
    return this.ingest.save({
      origin,
      sourceType: "ICS",
      sourceKey,
      title: origin === "ICS_URL" ? "ICS 구독 일정" : "ICS 파일 일정",
      calendarUrl: url,
      events: parsed.events,
      errors: parsed.errors,
    });
  }

  /** 기본 오늘~오늘+90일, 최대 366일 */
  private range(dto: ImportIcsDto): DateRange {
    const zone = dto.defaultTimeZone ?? systemTimeZone();
    const today = localDate(this.clock.now(), zone);
    const start = dto.rangeStart ?? today;
    const end = dto.rangeEnd ?? addDays(start, DEFAULT_RANGE_DAYS);
    if (!isRealDate(start) || !isRealDate(end)) throw invalid("기간 날짜를 확인해 주세요.", ["rangeStart", "rangeEnd"]);
    const days = daysBetween(start, end);
    if (days < 0) throw invalid("rangeEnd는 rangeStart 이후여야 합니다.", ["rangeEnd"]);
    if (days > MAX_RANGE_DAYS) throw invalid("기간은 최대 366일입니다.", ["rangeEnd"]);
    return { start, end };
  }
}

/** 확장자(.ics) 또는 형식(text/calendar)이 맞고 NUL이 없는 글 파일만 받는다. */
function looksLikeIcsFile(name: string, mimeType: string, content: Buffer): boolean {
  const named = name.toLowerCase().endsWith(".ics") || mimeType.toLowerCase().startsWith("text/calendar");
  return named && !content.includes(0);
}

function decodeIcs(bytes: Buffer): string {
  return bytes.toString("utf8").replace(/^﻿/, "");
}
