// preload(electron/preload.ts)가 window.roby로 여는 기능의 타입.
// 화면은 세션 토큰·포트를 모르고, 이 다섯 가지로만 Main에 부탁한다.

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

export interface RobyBridge {
  request(req: ApiRequest): Promise<ApiResult>;
  addDocuments(): Promise<ApiResult | { canceled: true }>;
  openGoogleAuth(url: string): Promise<boolean>;
  trash: {
    list(): Promise<string[]>;
    add(documentId: string): Promise<string[]>;
    remove(documentId: string): Promise<string[]>;
  };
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
