// 로컬 확인용 실행기: Electron 없이 백엔드를 띄운다.
// 무작위 세션 토큰을 표준 입력으로 넘기고, 준비되면 주소와 토큰을 보여준다.
// 사용: npm run start:local   (먼저 npm run build가 자동으로 실행된다)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const token = randomBytes(32).toString("hex");
const dbPath = process.env.ROBY_DB_PATH ?? join(process.cwd(), "data", "local.db");
mkdirSync(join(dbPath, ".."), { recursive: true });

const child = spawn(process.execPath, ["dist/main.js"], {
  env: { ...process.env, ROBY_DB_PATH: dbPath },
  stdio: ["pipe", "pipe", "inherit"],
});
child.stdin.write(`${token}\n`);

createInterface({ input: child.stdout }).on("line", (line) => {
  try {
    const msg = JSON.parse(line);
    if (msg.event === "ready") {
      const base = `http://127.0.0.1:${msg.port}/api`;
      console.log(`\nRObY 백엔드 준비됨\n  주소:  ${base}\n  토큰:  ${token}\n  DB:    ${dbPath}\n`);
      console.log(`  예시:  curl -H "Authorization: Bearer ${token}" ${base}/system/status\n`);
      console.log("  끝내려면 Ctrl+C");
      return;
    }
  } catch {
    // JSON이 아닌 줄은 그대로 보여준다.
  }
  console.log(line);
});

const stop = () => child.stdin.end();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
