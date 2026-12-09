/** C-01 명세의 Response 표를 그대로 옮긴 타입 */
export interface CreateSourceResponse {
  sourceId: string;
  sourceType: string;
  title: string;
  blockCount: number;
  contentHash: string;
  alreadyExists: boolean;
  createdAt: string;
}

/** C-02 명세의 Response 표를 그대로 옮긴 타입 */
export interface SourceDetailResponse {
  sourceId: string;
  sourceType: string;
  title: string;
  sender: { name: string | null; email: string | null } | null;
  receivedAt: string | null;
  blocks: { blockId: string; order: number; text: string }[];
  attachments: {
    attachmentId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    imported: boolean;
  }[];
  gmail: { messageId: string; threadId: string } | null;
  contentHash: string;
  analysisIds: string[];
  createdAt: string;
}
