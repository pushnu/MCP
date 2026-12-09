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
