import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { StartOptions } from "./backend";

export interface LaunchContext {
  isPackaged: boolean;
  /** app.getAppPath(): 개발 중에는 desktop 폴더 */
  appPath: string;
  /** process.resourcesPath: 설치본의 resources 폴더 */
  resourcesPath: string;
  /** process.execPath: RObY(Electron) 실행 파일 */
  execPath: string;
  env: NodeJS.ProcessEnv;
  /** os.totalmem(): 환경 변수가 없을 때 AI 모델 크기를 고르는 데 쓴다 */
  totalMemory: number;
  /** 설치본에 넣은 Google 데스크톱 OAuth 클라이언트(readBundledGoogleClient). 개발 중이면 null */
  googleClient: BundledGoogleClient | null;
}

export interface BundledGoogleClient {
  clientId: string;
  clientSecret: string | null;
}

/** 이보다 메모리가 많으면 qwen3:8b, 적으면 qwen3:4b (desktop/README.md의 RAM 기준) */
const LARGE_MODEL_MEMORY = 12 * 2 ** 30;

/**
 * 백엔드를 어떻게 띄울지 정한다.
 * - Node는 따로 설치하지 않는다. Electron 실행 파일을 ELECTRON_RUN_AS_NODE=1로 다시 띄워 그 안의 Node로 돌린다.
 *   better-sqlite3는 N-API 미리 빌드 파일이라 Electron의 Node에서도 그대로 열린다.
 * - 설치본: resources/backend/dist/main.js (scripts/stage-backend.mjs가 모은 것)
 * - 개발: 저장소 루트에서 `npm run build`로 만든 dist/main.js
 * - ROBY_NODE_PATH·ROBY_BACKEND_ENTRY로 바꿀 수 있다(경로는 비밀이 아니다).
 * - 사용자가 설치만 하고 쓰도록, 환경 변수가 없으면 AI 모델과 설치본의 Google 클라이언트를 백엔드에 넘긴다.
 */
export function backendLaunch(ctx: LaunchContext): StartOptions {
  const cwd = ctx.isPackaged ? join(ctx.resourcesPath, "backend") : resolve(ctx.appPath, "..");
  const env = withDefaults(ctx);
  const entry = env.ROBY_BACKEND_ENTRY ?? join(cwd, "dist", "main.js");
  const nodePath = env.ROBY_NODE_PATH;
  if (nodePath !== undefined && nodePath !== "") return { nodePath, entry, cwd, env: withoutRunAsNode(env) };
  return { nodePath: ctx.execPath, entry, cwd, env: { ...env, ELECTRON_RUN_AS_NODE: "1" } };
}

function withDefaults(ctx: LaunchContext): NodeJS.ProcessEnv {
  const env = { ...ctx.env };
  if (!env.ROBY_OLLAMA_MODEL?.trim())
    env.ROBY_OLLAMA_MODEL = ctx.totalMemory >= LARGE_MODEL_MEMORY ? "qwen3:8b" : "qwen3:4b";
  // 사용자가 자기 클라이언트를 넣었으면 설치본 값(특히 secret)을 섞지 않는다.
  if (!env.ROBY_GOOGLE_CLIENT_ID?.trim() && ctx.googleClient !== null) {
    env.ROBY_GOOGLE_CLIENT_ID = ctx.googleClient.clientId;
    if (ctx.googleClient.clientSecret !== null) env.ROBY_GOOGLE_CLIENT_SECRET = ctx.googleClient.clientSecret;
  }
  return env;
}

/**
 * 설치본 resources/backend/google-client.json(scripts/stage-backend.mjs가 만든다)을 읽는다. 없거나 틀리면 null.
 * 데스크톱 앱 클라이언트 값은 앱에 들어가 비밀이 될 수 없다(Google 설치형 앱 안내). 토큰은 PKCE로 지킨다.
 */
export function readBundledGoogleClient(path: string): BundledGoogleClient | null {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as { clientId?: unknown; clientSecret?: unknown };
    const clientId = typeof raw.clientId === "string" ? raw.clientId.trim() : "";
    if (clientId === "") return null;
    const secret = typeof raw.clientSecret === "string" ? raw.clientSecret.trim() : "";
    return { clientId, clientSecret: secret === "" ? null : secret };
  } catch {
    return null;
  }
}

function withoutRunAsNode(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  delete copy.ELECTRON_RUN_AS_NODE;
  return copy;
}
