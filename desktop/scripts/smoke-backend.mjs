// 설치본 안의 백엔드가 Electron 안의 Node로 켜지고 응답하는지 확인한다(03-open-issues V-01).
// 사용: node scripts/smoke-backend.mjs release/win-unpacked/roby.exe
// 임시 폴더의 빈 DB를 쓰고, 끝나면 지운다. 네트워크는 127.0.0.1만 쓴다.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const exe = resolve(process.argv[2] ?? "");
const entry = join(dirname(exe), "resources", "backend", "dist", "main.js");
const dir = mkdtempSync(join(tmpdir(), "roby-smoke-"));
const token = randomBytes(32).toString("hex");

const child = spawn(exe, [entry], {
  cwd: join(dirname(exe), "resources", "backend"),
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ROBY_DB_PATH: join(dir, "smoke.db") },
  stdio: ["pipe", "pipe", "inherit"],
  windowsHide: true,
});
child.stdin.write(`${token}\n`);

const timer = setTimeout(() => finish(new Error("30초 안에 백엔드가 준비되지 않았습니다.")), 30_000);

createInterface({ input: child.stdout }).on("line", async (line) => {
  let port;
  try {
    const msg = JSON.parse(line);
    if (msg.event !== "ready") return;
    port = msg.port;
  } catch {
    return;
  }
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/system/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();
    if (res.status !== 200) throw new Error(`상태 확인 응답이 ${res.status}입니다.`);
    console.log(`백엔드 응답 확인: 포트 ${port}, 보관함 ${body.vault?.status}`);
    finish(null);
  } catch (e) {
    finish(e);
  }
});

child.on("exit", (code) => finish(new Error(`백엔드가 일찍 끝났습니다(종료 코드 ${code}).`)));

let done = false;
function finish(error) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  child.removeAllListeners("exit");
  child.once("exit", () => {
    rmSync(dir, { recursive: true, force: true });
    if (error) {
      console.error(error.message);
      process.exit(1);
    }
    process.exit(0);
  });
  // 표준 입력을 닫으면 백엔드가 스스로 끝난다(src/main.ts).
  child.stdin.end();
}
