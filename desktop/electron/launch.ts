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
}

/**
 * 백엔드를 어떻게 띄울지 정한다.
 * - Node는 따로 설치하지 않는다. Electron 실행 파일을 ELECTRON_RUN_AS_NODE=1로 다시 띄워 그 안의 Node로 돌린다.
 *   better-sqlite3는 N-API 미리 빌드 파일이라 Electron의 Node에서도 그대로 열린다.
 * - 설치본: resources/backend/dist/main.js (scripts/stage-backend.mjs가 모은 것)
 * - 개발: 저장소 루트에서 `npm run build`로 만든 dist/main.js
 * - ROBY_NODE_PATH·ROBY_BACKEND_ENTRY로 바꿀 수 있다(경로는 비밀이 아니다).
 */
export function backendLaunch(ctx: LaunchContext): StartOptions {
  const cwd = ctx.isPackaged ? join(ctx.resourcesPath, "backend") : resolve(ctx.appPath, "..");
  const entry = ctx.env.ROBY_BACKEND_ENTRY ?? join(cwd, "dist", "main.js");
  const nodePath = ctx.env.ROBY_NODE_PATH;
  if (nodePath !== undefined && nodePath !== "") return { nodePath, entry, cwd, env: withoutRunAsNode(ctx.env) };
  return { nodePath: ctx.execPath, entry, cwd, env: { ...ctx.env, ELECTRON_RUN_AS_NODE: "1" } };
}

function withoutRunAsNode(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  delete copy.ELECTRON_RUN_AS_NODE;
  return copy;
}
