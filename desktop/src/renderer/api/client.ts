import { bridge, type ApiRequest, type ApiResult, type HttpMethod, type QueryValue } from "./bridge";

/** 백엔드가 준 실패. 화면은 code로 다음 행동을 정하고 message를 보여준다. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiFailure";
  }
}

type Listener = (failure: ApiFailure) => void;
const listeners = new Set<Listener>();

/** 모든 실패를 듣는다. 보관함 잠김(423)이면 앱이 잠금 해제 화면으로 바꾼다. */
export function onApiFailure(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function toFailure(result: ApiResult): ApiFailure {
  const err = (result.body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const code = typeof err?.code === "string" ? err.code : "UNKNOWN";
  const message = typeof err?.message === "string" ? err.message : "요청을 처리하지 못했습니다.";
  return new ApiFailure(result.status, code, message);
}

export async function call<T>(
  method: HttpMethod,
  path: string,
  options: { query?: Record<string, QueryValue>; body?: unknown } = {},
): Promise<T> {
  const req: ApiRequest = { method, path, ...options };
  const result = await bridge().request(req);
  return unwrap<T>(result);
}

export function unwrap<T>(result: ApiResult): T {
  if (result.ok) return result.body as T;
  const failure = toFailure(result);
  listeners.forEach((l) => l(failure));
  throw failure;
}

/** 화면에 보여줄 한 줄. ApiFailure가 아니면 일반 문구를 쓴다(오류 내용에 개인정보가 섞이지 않게). */
export function messageOf(e: unknown): string {
  return e instanceof ApiFailure ? e.message : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

/** path에 넣는 ID. 백엔드 ID는 영문·숫자·_- 뿐이라 그대로 쓰되, 다른 글자가 있으면 막는다. */
export function seg(id: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ApiFailure(400, "VALIDATION_ERROR", "ID 형식이 아닙니다.");
  return id;
}
