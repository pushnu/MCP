export interface GmailMessage {
  id: string;
  subject: string;
  from: string;
  to: string;
  receivedAt: number | null;
  snippet: string;
}

export interface GmailListInput {
  query?: string;
  pageToken?: string;
}

export interface GmailAttachment {
  id: string;
  name: string;
  size: number;
}

export type GmailFailure =
  { status: "auth-required" | "error"; message: string } | { status: "cancelled" };

export type GmailLoadResult =
  | { status: "ok"; messages: GmailMessage[]; nextPageToken: string | null; unavailable: number }
  | GmailFailure;

export interface GmailApi {
  load: (input?: GmailListInput) => Promise<GmailLoadResult>;
  attachments: (
    messageId: string
  ) => Promise<{ status: "ok"; attachments: GmailAttachment[] } | GmailFailure>;
  saveAttachment: (messageId: string, partId: string) => Promise<{ status: "ok" } | GmailFailure>;
}
