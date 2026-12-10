// 패키징 전에 백엔드를 desktop/build/backend에 모은다. electron-builder가 resources/backend로 넣는다.
// - 저장소 루트의 dist(백엔드 빌드)와 운영 의존성(npm ls --omit=dev)만 복사한다. 네트워크를 쓰지 않는다.
// - better-sqlite3는 대상 플랫폼의 미리 빌드된 파일(N-API)만 남긴다. Electron 안의 Node로 그대로 열린다.
// 사용: node scripts/stage-backend.mjs [--platform win32|linux|darwin] [--arch x64|arm64]
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    platform: { type: "string", default: process.platform },
    arch: { type: "string", default: process.arch },
    "skip-build": { type: "boolean", default: false },
  },
});
const target = `${values.platform}-${values.arch}`;
const desktop = join(import.meta.dirname, "..");
const root = join(desktop, "..");
const out = join(desktop, "build", "backend");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const run = (args) => execFileSync(npm, args, { cwd: root, encoding: "utf8", shell: process.platform === "win32" });

if (!values["skip-build"]) run(["run", "build"]);
if (!existsSync(join(root, "dist", "main.js"))) throw new Error("백엔드 빌드(dist/main.js)가 없습니다.");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 1. 백엔드 빌드. 타입 선언과 소스맵은 뺀다.
cpSync(join(root, "dist"), join(out, "dist"), {
  recursive: true,
  filter: (src) => !src.endsWith(".d.ts") && !src.endsWith(".map") && !src.endsWith(".tsbuildinfo"),
});

// 2. ESM으로 읽히도록 package.json의 필요한 칸만 둔다.
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify({ name: pkg.name, version: pkg.version, private: true, type: "module", dependencies: pkg.dependencies }, null, 2)}\n`,
);

// 3. 운영 의존성. 루트에 설치된 것을 그대로 복사한다.
const paths = run(["ls", "--omit=dev", "--all", "--parseable"])
  .split(/\r?\n/)
  .filter((p) => p !== "" && p !== root);
for (const p of paths) {
  const rel = relative(root, p);
  if (!rel.startsWith(`node_modules${sep}`)) continue;
  cpSync(p, join(out, rel), { recursive: true, filter: (src) => keep(relative(p, src)) });
}

// 4. better-sqlite3는 실행에 필요한 lib와 대상 플랫폼 파일만.
const sqlite = join(out, "node_modules", "better-sqlite3");
for (const dir of ["deps", "src", "build"]) rmSync(join(sqlite, dir), { recursive: true, force: true });
for (const file of readdirSync(join(sqlite, "prebuilds"))) {
  if (file !== `${target}.node`) rmSync(join(sqlite, "prebuilds", file));
}
if (!existsSync(join(sqlite, "prebuilds", `${target}.node`)))
  throw new Error(`better-sqlite3 ${target} 파일이 없습니다.`);

// 5. Google 데스크톱 OAuth 클라이언트. 패키징하는 PC·CI의 환경 변수에서 읽어 넣는다. 사용자는 설치 후 로그인만 한다.
//    데스크톱 앱 클라이언트 값은 앱에 들어가 비밀이 될 수 없다(Google 설치형 앱 안내). 값은 출력하지 않는다.
const clientId = process.env.ROBY_GOOGLE_CLIENT_ID?.trim();
if (clientId) {
  const clientSecret = process.env.ROBY_GOOGLE_CLIENT_SECRET?.trim() || null;
  writeFileSync(join(out, "google-client.json"), `${JSON.stringify({ clientId, clientSecret })}\n`);
} else {
  console.warn("ROBY_GOOGLE_CLIENT_ID가 없어 Google 연결이 꺼진 설치본을 만듭니다.");
}

console.log(`백엔드를 모았습니다: ${relative(desktop, out)} (${target}, 의존성 ${paths.length}개)`);

/** 패키지 안에서 실행에 필요 없는 것(시험, 문서 원본, 소스맵)은 뺀다. */
function keep(rel) {
  if (rel === "") return true;
  const parts = rel.split(sep);
  if (parts.includes("node_modules")) return false;
  const name = parts.at(-1);
  return !name.endsWith(".map") && !name.endsWith(".md") && !["test", "tests", "__tests__"].includes(parts[0]);
}
