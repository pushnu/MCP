import { Inject, Injectable } from "@nestjs/common";
import { GoogleApi } from "../connector/google-api.js";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

/** 본문 데이터 없이 첨부·ICS 여부를 알 만큼의 구조만 받는다(3단계까지). */
const STRUCTURE_FIELDS =
  "id,threadId,snippet,internalDate,payload(mimeType,filename,headers,parts(mimeType,filename,parts(mimeType,filename,parts(mimeType,filename))))";

/** Gmail 메일의 한 부분(MIME part). 받은 JSON 중 쓰는 값만 */
export interface GmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}

export interface GmailMessage {
  id: string;
  threadId: string;
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
}

/** Gmail REST의 읽기 호출. 토큰과 signal은 GoogleAccess.withToken이 준다. */
@Injectable()
export class GmailClient {
  constructor(@Inject(GoogleApi) private readonly api: GoogleApi) {}

  async list(
    token: string,
    p: { q: string; maxResults: number; pageToken: string | null },
    signal: AbortSignal,
  ): Promise<{ ids: { id: string; threadId: string }[]; nextPageToken: string | null }> {
    const params = new URLSearchParams({ maxResults: String(p.maxResults) });
    if (p.q !== "") params.set("q", p.q);
    if (p.pageToken !== null) params.set("pageToken", p.pageToken);
    const json = (await this.api.get(`${BASE}?${params.toString()}`, token, signal)) as {
      messages?: { id?: unknown; threadId?: unknown }[];
      nextPageToken?: unknown;
    };
    const ids = (json.messages ?? []).flatMap((m) =>
      typeof m.id === "string" ? [{ id: m.id, threadId: typeof m.threadId === "string" ? m.threadId : m.id }] : [],
    );
    return { ids, nextPageToken: typeof json.nextPageToken === "string" ? json.nextPageToken : null };
  }

  /** 머리글과 MIME 구조만(본문 데이터 없음) */
  structure(token: string, id: string, signal: AbortSignal): Promise<GmailMessage> {
    const params = new URLSearchParams({ format: "full", fields: STRUCTURE_FIELDS });
    return this.api.get(
      `${BASE}/${encodeURIComponent(id)}?${params.toString()}`,
      token,
      signal,
    ) as Promise<GmailMessage>;
  }

  /** 본문까지 전부(F-06). 첨부 내용은 attachment()로 따로 받는다. */
  full(token: string, id: string, signal: AbortSignal): Promise<GmailMessage> {
    return this.api.get(`${BASE}/${encodeURIComponent(id)}?format=full`, token, signal) as Promise<GmailMessage>;
  }

  /** 첨부 내용(base64url). Gmail 첨부 토큰은 바뀔 수 있어 저장하지 않고 매번 새 메일에서 얻는다. */
  async attachment(token: string, messageId: string, attachmentId: string, signal: AbortSignal): Promise<string> {
    const json = (await this.api.get(
      `${BASE}/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
      token,
      signal,
    )) as { data?: unknown };
    if (typeof json.data !== "string") throw new Error("gmail attachment response is malformed");
    return json.data;
  }
}

/** 머리글 값(대소문자 무시). 없으면 null */
export function header(part: GmailPart | undefined, name: string): string | null {
  const lower = name.toLowerCase();
  return part?.headers?.find((h) => h.name.toLowerCase() === lower)?.value ?? null;
}

/** 모든 부분을 깊이 우선으로 펼친다. */
export function flattenParts(part: GmailPart | undefined): GmailPart[] {
  if (!part) return [];
  return [part, ...(part.parts ?? []).flatMap(flattenParts)];
}

export const isIcsPart = (p: GmailPart): boolean =>
  ["text/calendar", "application/ics"].includes((p.mimeType ?? "").toLowerCase()) ||
  (p.filename ?? "").toLowerCase().endsWith(".ics");
