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

/** B-05 명세의 items[] */
export interface DocumentListItem {
  documentId: string;
  title: string;
  docType: string;
  fileName: string;
  mimeType: string;
  currentVersion: number;
  sizeBytes: number;
  issuedAt: string | null;
  expiresAt: string | null;
  tags: string[];
  updatedAt: string;
  trashedAt: string | null;
}

/** B-05 명세의 Response 표를 그대로 옮긴 타입 */
export interface DocumentListResponse {
  items: DocumentListItem[];
  nextCursor: string | null;
}

/** B-06 명세의 Response 표를 그대로 옮긴 타입 */
export interface DocumentDetailResponse {
  documentId: string;
  title: string;
  docType: string;
  fileName: string;
  mimeType: string;
  currentVersion: number;
  issuedAt: string | null;
  expiresAt: string | null;
  tags: string[];
  integrity: "OK" | "FAILED" | "NOT_CHECKED";
  versions: {
    version: number;
    sizeBytes: number;
    note: string | null;
    createdAt: string;
  }[];
  linkedProfileFieldIds: string[];
  createdAt: string;
  updatedAt: string;
  trashedAt: string | null;
}

/** B-07 명세의 Response 표를 그대로 옮긴 타입 */
export interface AddVersionResponse {
  documentId: string;
  version: number;
  previousVersion: number;
  invalidatedApprovals: string[];
  affectedAnalyses: string[];
}

/** B-08 명세의 Response 표를 그대로 옮긴 타입 */
export interface DeleteDocumentResponse {
  documentId: string;
  deleted: boolean;
  deletedVersions: number;
  invalidatedApprovals: string[];
}

/** B-10 명세의 Response 표를 그대로 옮긴 타입 */
export interface TrashDocumentResponse {
  documentId: string;
  trashedAt: string;
  invalidatedApprovals: string[];
}

/** B-11 명세의 Response 표를 그대로 옮긴 타입 */
export interface RestoreDocumentResponse {
  documentId: string;
  restored: boolean;
}
