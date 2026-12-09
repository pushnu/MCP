// 화면(renderer)이 보낸 요청을 백엔드로 넘기기 전에 검사한다.
// 화면은 세션 토큰과 포트를 모른다. Main만 주소를 만들고 토큰을 붙인다.

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof METHODS)[number];

export type QueryValue = string | number | boolean | null | undefined | string[];

export interface ApiRequest {
  method: HttpMethod;
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
}

export class RequestRejected extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "RequestRejected";
  }
}

const SEGMENT = /^[A-Za-z0-9_-]+$/;
const QUERY_KEY = /^[A-Za-z][A-Za-z0-9]*$/;
const MAX_PATH = 300;

/** Google이 브라우저로 부르는 콜백은 화면이 부를 일이 없다. */
const BLOCKED_PATHS = ["/connectors/google/callback"];

/** 화면이 보낸 값이 ApiRequest 모양인지 확인한다. IPC로 온 값은 무엇이든 될 수 있다. */
export function parseApiRequest(raw: unknown): ApiRequest {
  if (typeof raw !== "object" || raw === null) throw new RequestRejected("요청 형식이 아닙니다.");
  const r = raw as Record<string, unknown>;
  if (typeof r.method !== "string" || !(METHODS as readonly string[]).includes(r.method)) {
    throw new RequestRejected("허용하지 않은 method입니다.");
  }
  if (typeof r.path !== "string") throw new RequestRejected("path가 없습니다.");
  checkPath(r.path);
  const query = r.query === undefined ? undefined : checkQuery(r.query);
  return { method: r.method as HttpMethod, path: r.path, query, body: r.body };
}

function checkPath(path: string): void {
  if (path.length > MAX_PATH || !path.startsWith("/")) throw new RequestRejected("path 형식이 아닙니다.");
  const segments = path.slice(1).split("/");
  if (segments.some((s) => !SEGMENT.test(s))) throw new RequestRejected("path 형식이 아닙니다.");
  if (BLOCKED_PATHS.some((b) => path === b || path.startsWith(`${b}/`))) {
    throw new RequestRejected("화면에서 부를 수 없는 경로입니다.");
  }
}

function checkQuery(raw: unknown): Record<string, QueryValue> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new RequestRejected("query 형식이 아닙니다.");
  const out: Record<string, QueryValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!QUERY_KEY.test(key)) throw new RequestRejected("query 이름 형식이 아닙니다.");
    const ok =
      value === undefined ||
      value === null ||
      typeof value === "string" ||
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value)) ||
      (Array.isArray(value) && value.every((v) => typeof v === "string"));
    if (!ok) throw new RequestRejected("query 값 형식이 아닙니다.");
    out[key] = value as QueryValue;
  }
  return out;
}

/** 백엔드 주소를 만든다. 값이 없거나 null인 query는 보내지 않고, 배열은 같은 이름으로 여러 번 보낸다. */
export function buildApiUrl(port: number, req: ApiRequest): URL {
  const url = new URL(`http://127.0.0.1:${port}/api${req.path}`);
  for (const [key, value] of Object.entries(req.query ?? {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) value.forEach((v) => url.searchParams.append(key, v));
    else url.searchParams.append(key, String(value));
  }
  return url;
}

/** Google 로그인 주소만 기본 브라우저로 연다. */
export function isGoogleAuthUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname === "accounts.google.com";
  } catch {
    return false;
  }
}
