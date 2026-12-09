/** C-03 명세의 Response 표를 그대로 옮긴 타입 */
export interface PreviewResponse {
  previewId: string;
  provider: string;
  model: string;
  payload: { blocks: { blockId: string; text: string }[] };
  redactions: { type: string; count: number }[];
  excluded: { signature: boolean; recipients: boolean; attachments: boolean };
  estimatedInputTokens: number;
  payloadHash: string;
  expiresAt: string;
}

/** C-04 명세의 Response 표를 그대로 옮긴 타입 */
export interface CreateAnalysisResponse {
  analysisId: string;
  status: "QUEUED" | "PROCESSING" | "SUCCEEDED" | "FAILED";
  sourceId: string;
  createdAt: string;
}
