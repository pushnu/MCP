import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { GoogleAccess } from "../connector/google-access.js";
import { GoogleHttpError } from "../connector/google-auth.api.js";
import type { SourceAttachmentRow, SourceRecord } from "../source/source.repository.js";
import { parseSender, SourceService } from "../source/source.service.js";
import type { SearchMailQuery } from "./dto/search-mail.query.js";
import { buildGmailQuery } from "./gmail-query.js";
import { attachmentList, bodyText, findPart } from "./gmail-mime.js";
import { flattenParts, GmailClient, header, isIcsPart, type GmailMessage } from "./gmail.client.js";
import { gmailError } from "./mail-errors.js";
import type { ImportMailResponse, MailItemResponse, MailListResponse } from "./responses.js";

/** 메일 첨부 크기(03 보완점의 임의 값): 파일당 10MB, 합계 25MB */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS_TOTAL_BYTES = 25 * 1024 * 1024;
const MESSAGE_ID = /^[A-Za-z0-9]{1,64}$/;

const tooLarge = (): ApiError =>
  new ApiError(413, "FILE_TOO_LARGE", "첨부는 파일당 10MB, 합계 25MB까지 가져올 수 있습니다.");
const mailNotFound = (): ApiError => new ApiError(404, "NOT_FOUND", "메일을 찾을 수 없습니다.");
const attachmentNotFound = (): ApiError => new ApiError(404, "NOT_FOUND", "첨부를 찾을 수 없습니다.");

/** 메일 호출 실패. Gmail 404는 메일이 없다는 뜻이다. */
const importError = (e: unknown): ApiError =>
  e instanceof GoogleHttpError && e.status === 404 ? mailNotFound() : gmailError(e);

export const isIcsAttachment = (a: { fileName: string; mimeType: string }): boolean =>
  ["text/calendar", "application/ics"].includes(a.mimeType) || a.fileName.toLowerCase().endsWith(".ics");

/** 머리글을 동시에 받는 수 */
const STRUCTURE_CONCURRENCY = 5;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Gmail snippet은 HTML 문자 참조로 온다. */
const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref.startsWith("#x") || ref.startsWith("#X")) return String.fromCodePoint(parseInt(ref.slice(2), 16));
    if (ref.startsWith("#")) return String.fromCodePoint(parseInt(ref.slice(1), 10));
    return ENTITIES[ref.toLowerCase()] ?? whole;
  });

const toIso = (ms: number): string => new Date(ms).toISOString().replace(".000Z", "Z");

/** 순서를 지키며 최대 n개씩 동시에 처리한다. */
async function mapLimit<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return results;
}

@Injectable()
export class MailService {
  constructor(
    @Inject(GoogleAccess) private readonly google: GoogleAccess,
    @Inject(GmailClient) private readonly gmail: GmailClient,
    @Inject(SourceService) private readonly sources: SourceService,
  ) {}

  /** F-05 메일 검색. 메타데이터와 snippet만 받아 보여주고 저장하지 않는다. */
  async search(q: SearchMailQuery): Promise<MailListResponse> {
    const appliedQuery = buildGmailQuery(q);
    let found: { messages: GmailMessage[]; nextPageToken: string | null };
    try {
      found = await this.google.withToken("GMAIL_READ", async (token, signal) => {
        const page = await this.gmail.list(
          token,
          { q: appliedQuery, maxResults: q.limit, pageToken: q.cursor ?? null },
          signal,
        );
        const messages = await mapLimit(page.ids, STRUCTURE_CONCURRENCY, (m) =>
          this.gmail.structure(token, m.id, signal),
        );
        return { messages, nextPageToken: page.nextPageToken };
      });
    } catch (e) {
      throw gmailError(e);
    }
    return {
      items: found.messages.map((m) => this.toItem(m)),
      nextCursor: found.nextPageToken,
      appliedQuery,
    };
  }

  /**
   * F-06 메일 가져오기. 처음에는 본문과 첨부 목록만 가져오고, 첨부는 우리가 발급한 ID로 다시 요청한다.
   * 이미 가져온 메일이고 새로 받을 첨부가 없으면 Google을 부르지 않는다. 저장은 네트워크가 끝난 뒤 한다.
   */
  async import(messageId: string, attachmentIds: string[]): Promise<{ created: boolean; body: ImportMailResponse }> {
    if (!MESSAGE_ID.test(messageId)) {
      throw new ApiError(400, "VALIDATION_ERROR", "메일 ID 형식을 확인해 주세요.", { fields: ["messageId"] });
    }
    const wantedIds = attachmentIds.map((id) => {
      try {
        return fromApiId("ATT", id);
      } catch {
        throw attachmentNotFound();
      }
    });

    const existing = this.sources.findGmailSource(messageId);
    if (!existing) {
      // 처음 가져오는 메일에는 아직 우리가 발급한 첨부 ID가 없다.
      if (wantedIds.length > 0) throw attachmentNotFound();
      const message = await this.fetchMessage(messageId);
      const { source, alreadyExists } = this.sources.register({
        sourceType: "MAIL_GMAIL",
        title: header(message.payload, "Subject")?.trim() || "(제목 없음)",
        text: bodyText(message.payload) || (header(message.payload, "Subject") ?? ""),
        sender: header(message.payload, "From"),
        receivedAt: toIso(Number(message.internalDate) || 0),
        fileName: null,
        mimeType: null,
        attachments: attachmentList(message.payload),
        gmail: { messageId: message.id, threadId: message.threadId },
      });
      return { created: !alreadyExists, body: this.importResponse(source, alreadyExists) };
    }

    const attachments = this.sources.attachmentsOf(existing.id);
    const wanted = wantedIds.map((id) => attachments.find((a) => a.publicId === id) ?? null);
    if (wanted.some((a) => a === null || a.partId === null)) throw attachmentNotFound();
    const missing = (wanted as SourceAttachmentRow[]).filter((a) => !a.imported);
    if (missing.length > 0) {
      const contents = await this.downloadAttachments(messageId, missing);
      this.sources.storeAttachmentContents(contents);
    }
    return { created: false, body: this.importResponse(existing, true) };
  }

  private async fetchMessage(messageId: string): Promise<GmailMessage> {
    try {
      return await this.google.withToken("GMAIL_READ", (token, signal) => this.gmail.full(token, messageId, signal));
    } catch (e) {
      throw importError(e);
    }
  }

  /** 메일을 다시 받아 파트 번호로 첨부를 찾고 내려받는다. 받은 크기를 실제로 세어 넘으면 중단한다. */
  private async downloadAttachments(
    messageId: string,
    wanted: SourceAttachmentRow[],
  ): Promise<{ publicId: string; content: Buffer }[]> {
    // 알려준 크기로 먼저 거른다(내려받기 전).
    if (wanted.some((a) => a.sizeBytes > MAX_ATTACHMENT_BYTES)) throw tooLarge();
    if (wanted.reduce((sum, a) => sum + a.sizeBytes, 0) > MAX_ATTACHMENTS_TOTAL_BYTES) throw tooLarge();
    try {
      return await this.google.withToken("GMAIL_READ", async (token, signal) => {
        const message = await this.gmail.full(token, messageId, signal);
        const out: { publicId: string; content: Buffer }[] = [];
        let total = 0;
        for (const a of wanted) {
          const part = findPart(message.payload, a.partId!);
          if (!part) throw attachmentNotFound();
          const data =
            part.body?.data ??
            (part.body?.attachmentId === undefined
              ? ""
              : await this.gmail.attachment(token, messageId, part.body.attachmentId, signal));
          // base64 길이로 먼저 거르고, 푼 뒤 실제 크기를 센다.
          if (data.length > Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 4) throw tooLarge();
          const content = Buffer.from(data, "base64url");
          total += content.length;
          if (content.length > MAX_ATTACHMENT_BYTES || total > MAX_ATTACHMENTS_TOTAL_BYTES) throw tooLarge();
          out.push({ publicId: a.publicId, content });
        }
        return out;
      });
    } catch (e) {
      throw importError(e);
    }
  }

  private importResponse(source: SourceRecord, alreadyExists: boolean): ImportMailResponse {
    const attachments = this.sources.attachmentsOf(source.id).map((a) => ({
      attachmentId: toApiId("ATT", a.publicId),
      fileName: a.fileName,
      mimeType: a.mimeType,
      imported: a.imported,
    }));
    return {
      sourceId: toApiId("SRC", source.publicId),
      sourceType: source.sourceType,
      title: source.envelope.title,
      blockCount: source.blockCount,
      attachments,
      icsAttachmentIds: attachments.filter(isIcsAttachment).map((a) => a.attachmentId),
      alreadyExists,
      createdAt: new Date(source.createdAt * 1000).toISOString().replace(".000Z", "Z"),
    };
  }

  private toItem(m: GmailMessage): MailItemResponse {
    const parts = flattenParts(m.payload);
    const attachments = parts.filter((p) => (p.filename ?? "") !== "");
    const internal = Number(m.internalDate);
    return {
      messageId: m.id,
      threadId: m.threadId,
      subject: header(m.payload, "Subject") ?? "",
      from: parseSender(header(m.payload, "From")) ?? { name: null, email: null },
      receivedAt: toIso(Number.isFinite(internal) ? internal : 0),
      snippet: decodeEntities(m.snippet ?? ""),
      hasAttachments: attachments.length > 0,
      hasIcs: parts.some(isIcsPart),
      importedSourceId: this.sources.importedGmailSourceId(m.id),
    };
  }
}
