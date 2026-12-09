import type { SourceType } from "../source/source.repository.js";

export interface MailItemResponse {
  messageId: string;
  threadId: string;
  subject: string;
  from: { name: string | null; email: string | null };
  receivedAt: string;
  snippet: string;
  hasAttachments: boolean;
  hasIcs: boolean;
  importedSourceId: string | null;
}

export interface MailListResponse {
  items: MailItemResponse[];
  nextCursor: string | null;
  appliedQuery: string;
}

export interface ImportMailResponse {
  sourceId: string;
  /** 본문이 같은 붙여넣기 출처를 돌려주면 그 출처의 종류 */
  sourceType: SourceType;
  title: string;
  blockCount: number;
  attachments: { attachmentId: string; fileName: string; mimeType: string; imported: boolean }[];
  icsAttachmentIds: string[];
  alreadyExists: boolean;
  createdAt: string;
}
