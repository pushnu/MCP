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

/** C-05 명세의 Response 표를 그대로 옮긴 타입 */
export interface AnalysisResponse {
  analysisId: string;
  status: "QUEUED" | "PROCESSING" | "SUCCEEDED" | "FAILED";
  sourceId: string;
  sourceContentHash: string;
  summary: string | null;
  infoRequirements: {
    requirementId: string;
    key: string | null;
    label: string;
    required: boolean;
    evidence: { blockId: string; quote: string };
  }[];
  documentRequirements: {
    requirementId: string;
    name: string;
    docType: string;
    required: boolean;
    templateId: string | null;
    evidence: { blockId: string; quote: string };
  }[];
  eventCandidates: {
    candidateId: string;
    kind: string;
    title: string;
    start: string | null;
    end: string | null;
    needsConfirmation: boolean;
  }[];
  uncertainties: { target: string; reason: string }[];
  error: { code: string; message: string } | null;
  createdAt: string;
  completedAt: string | null;
}
