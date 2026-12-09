import { Inject, Injectable } from "@nestjs/common";
import { GoogleAccess } from "../connector/google-access.js";
import { parseSender, SourceService } from "../source/source.service.js";
import type { SearchMailQuery } from "./dto/search-mail.query.js";
import { buildGmailQuery } from "./gmail-query.js";
import { flattenParts, GmailClient, header, isIcsPart, type GmailMessage } from "./gmail.client.js";
import { gmailError } from "./mail-errors.js";
import type { MailItemResponse, MailListResponse } from "./responses.js";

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
  const results = new Array<R>(items.length);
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
