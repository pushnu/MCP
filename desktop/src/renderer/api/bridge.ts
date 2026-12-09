// preload(electron/preload.ts)가 window.roby로 여는 기능의 타입.
// 화면은 세션 토큰·포트를 모르고, 이 열 가지로만 Main에 부탁한다.

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type QueryValue = string | number | boolean | null | undefined | string[];

export interface ApiRequest {
  method: HttpMethod;
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
}

export interface ApiResult {
  ok: boolean;
  status: number;
  body: unknown;
}

export interface AppInfo {
  startedAt: string;
  backendReady: boolean;
}

/** B-09로 받은 파일. 화면 메모리에만 둔다. */
export interface DocumentFile {
  ok: true;
  status: number;
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
  version: number;
}

export interface RobyBridge {
  request(req: ApiRequest): Promise<ApiResult>;
  addDocuments(): Promise<ApiResult | { canceled: true }>;
  addDocumentVersion(documentId: string, currentVersion: number): Promise<ApiResult | { canceled: true }>;
  addSourceFile(kind: "MAIL" | "NOTICE"): Promise<ApiResult | { canceled: true }>;
  importIcsFile(timeZone: string): Promise<ApiResult | { canceled: true }>;
  exportDraft(draftId: string, fileName: string): Promise<ApiResult | { canceled: true }>;
  documentFile(documentId: string, version?: number): Promise<DocumentFile | ApiResult>;
  exportDocument(documentId: string, fileName: string): Promise<ApiResult | { canceled: true }>;
  openGoogleAuth(url: string): Promise<boolean>;
  appInfo(): Promise<AppInfo | null>;
}

declare global {
  interface Window {
    roby?: RobyBridge;
  }
}

export function bridge(): RobyBridge {
  if (window.roby === undefined) throw new Error("RObY 앱 안에서 열어 주세요.");
  return window.roby;
}
