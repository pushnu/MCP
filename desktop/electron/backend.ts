import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { buildApiUrl, type ApiRequest } from "./request-guard";

/** 화면으로 돌려주는 결과. 화면은 status와 body만 본다. */
export interface ApiResult {
  ok: boolean;
  status: number;
  body: unknown;
}

export interface BackendConnection {
  port: number;
  token: string;
}

export interface StartOptions {
  nodePath: string;
  entry: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export interface RunningBackend extends BackendConnection {
  stop(): void;
}

/**
 * 백엔드 준비 대기. 보통 15~20초 걸리고, 설치 직후 첫 실행은 새 파일을 처음 읽느라(백신 검사 포함) 30초를 넘긴다.
 */
export const BACKEND_READY_TIMEOUT_MS = 120_000;

/**
 * NestJS 백엔드를 자식 프로세스로 띄운다.
 * - 세션 토큰은 실행할 때마다 새로 만들고 표준 입력 첫 줄로만 넘긴다(환경 변수·명령행은 다른 프로세스가 볼 수 있다).
 * - 백엔드는 준비되면 표준 출력에 {"event":"ready","port":N} 한 줄을 쓴다.
 */
export function startBackend(options: StartOptions): Promise<RunningBackend> {
  const token = randomBytes(32).toString("hex");
  const child: ChildProcessWithoutNullStreams = spawn(options.nodePath, [options.entry], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdin.write(`${token}\n`);
  // 백엔드 오류 출력은 개발자가 볼 수 있게 그대로 넘긴다. 백엔드는 개인정보를 로그에 쓰지 않는다.
  child.stderr.pipe(process.stderr);

  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(
      () => fail(new Error("백엔드가 제시간에 준비되지 않았습니다.")),
      options.timeoutMs ?? BACKEND_READY_TIMEOUT_MS,
    );

    function fail(err: Error): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(err);
    }

    createInterface({ input: child.stdout }).on("line", (line) => {
      if (settled) return;
      const port = readyPort(line);
      if (port === null) return;
      settled = true;
      clearTimeout(timer);
      resolve({ port, token, stop: () => child.stdin.end() });
    });
    child.once("error", (err) => fail(err));
    child.once("exit", (code) => fail(new Error(`백엔드가 종료되었습니다(코드 ${code ?? "없음"}).`)));
  });
}

/** 준비 알림 한 줄이면 포트를, 아니면 null을 준다. */
export function readyPort(line: string): number | null {
  try {
    const msg = JSON.parse(line) as { event?: unknown; port?: unknown };
    if (msg.event === "ready" && typeof msg.port === "number" && Number.isInteger(msg.port) && msg.port > 0) {
      return msg.port;
    }
  } catch {
    // JSON이 아닌 줄은 무시한다.
  }
  return null;
}

/** 검사를 마친 요청을 백엔드로 보낸다. 토큰은 여기서만 붙는다. */
export async function callBackend(
  conn: BackendConnection,
  req: ApiRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult> {
  const headers: Record<string, string> = { Authorization: `Bearer ${conn.token}` };
  let body: string | undefined;
  if (req.body !== undefined && req.method !== "GET") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(req.body);
  }
  const res = await fetchImpl(buildApiUrl(conn.port, req), { method: req.method, headers, body });
  return { ok: res.ok, status: res.status, body: await readBody(res) };
}

/** 파일 여러 개를 multipart로 보낸다(B-04). */
export async function uploadToBackend(
  conn: BackendConnection,
  path: string,
  form: FormData,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult> {
  const res = await fetchImpl(buildApiUrl(conn.port, { method: "POST", path }), {
    method: "POST",
    headers: { Authorization: `Bearer ${conn.token}` },
    body: form,
  });
  return { ok: res.ok, status: res.status, body: await readBody(res) };
}

/** 파일로 받은 결과(B-09). 실패면 백엔드 오류 본문을 그대로 준다. */
export type FileResult =
  { ok: true; status: number; bytes: Uint8Array; mimeType: string; fileName: string; version: number } | ApiResult;

/** 바이너리 응답을 받는다(B-09). 파일 이름은 Content-Disposition의 filename*=UTF-8''에서 읽는다. */
export async function downloadFromBackend(
  conn: BackendConnection,
  req: ApiRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<FileResult> {
  const headers: Record<string, string> = { Authorization: `Bearer ${conn.token}` };
  let body: string | undefined;
  // D-05처럼 POST로 받는 파일은 확인 값을 JSON 본문에 담는다.
  if (req.body !== undefined && req.method !== "GET") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(req.body);
  }
  const res = await fetchImpl(buildApiUrl(conn.port, req), { method: req.method, headers, body });
  if (!res.ok) return { ok: false, status: res.status, body: await readBody(res) };
  return {
    ok: true,
    status: res.status,
    bytes: new Uint8Array(await res.arrayBuffer()),
    mimeType: res.headers.get("content-type") ?? "application/octet-stream",
    fileName: fileNameOf(res.headers.get("content-disposition")),
    version: Number(res.headers.get("x-document-version") ?? "0"),
  };
}

/** attachment; filename*=UTF-8''%EC... → 디코딩한 이름. 없거나 깨졌으면 "document" */
export function fileNameOf(disposition: string | null): string {
  const m = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "");
  if (!m) return "document";
  try {
    return decodeURIComponent(m[1]!.trim());
  } catch {
    return "document";
  }
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** 백엔드에 닿지 못했을 때 화면에 줄 결과. 오류 모양은 백엔드와 같게 맞춘다. */
export function unavailable(): ApiResult {
  return {
    ok: false,
    status: 0,
    body: {
      error: { code: "BACKEND_UNAVAILABLE", message: "로비 백엔드에 연결하지 못했습니다. 앱을 다시 시작해 주세요." },
    },
  };
}
