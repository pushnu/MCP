/** B-04 명세의 results[] */
export interface CreateDocumentResult {
  index: number;
  fileName: string;
  status: "STORED" | "FAILED";
  documentId: string | null;
  version: number | null;
  duplicateOf: string | null;
  error: { code: string; message: string } | null;
}

/** B-04 명세의 Response 표를 그대로 옮긴 타입 */
export interface CreateDocumentsResponse {
  results: CreateDocumentResult[];
  storedCount: number;
  failedCount: number;
}
