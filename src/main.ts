import { NestFactory } from "@nestjs/core";
import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { AppModule } from "./app.module.js";
import { configureApp } from "./configure-app.js";
import { Clock } from "./core/clock.js";
import { Db } from "./core/db.js";
import { loadMigrations } from "./core/migrations.js";
import { prepareDatabase } from "./core/startup.js";

/** Electron Main이 표준 입력 첫 줄로 세션 토큰을 준다. 환경 변수·명령행은 다른 프로세스가 볼 수 있어 쓰지 않는다. */
function readSessionToken(): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: process.stdin });
    let settled = false;
    rl.once("line", (line) => {
      settled = true;
      const token = line.trim();
      if (token.length < 32) reject(new Error("session token must be at least 32 characters"));
      else resolve(token);
      rl.close();
    });
    rl.once("close", () => {
      if (!settled) reject(new Error("stdin closed before session token"));
    });
  });
}

/** DB 파일은 사용자 앱 데이터 폴더에 둔다. 경로는 비밀이 아니므로 환경 변수로 바꿀 수 있다. */
function resolveDbPath(): string {
  const base = process.env.APPDATA ?? join(homedir(), ".config");
  return process.env.ROBY_DB_PATH ?? join(base, "RObY", "roby.db");
}

/** 마이그레이션할 일이 있으면 그 전에 백업 API로 복사해 둔다. 실패하면 시작하지 않는다. */
async function backupBeforeMigration(dbPath: string): Promise<void> {
  if (!existsSync(dbPath)) return;
  const conn = new Database(dbPath);
  try {
    const version = conn.pragma("user_version", { simple: true }) as number;
    if (version < loadMigrations().length) await conn.backup(`${dbPath}.v${version}.bak`);
  } finally {
    conn.close();
  }
}

async function bootstrap(): Promise<void> {
  const sessionToken = await readSessionToken();
  const dbPath = resolveDbPath();
  mkdirSync(dirname(dbPath), { recursive: true });
  await backupBeforeMigration(dbPath);

  const app = await NestFactory.create(AppModule.forRoot({ dbPath, sessionToken }), { logger: ["error", "warn"] });
  configureApp(app);
  prepareDatabase(app.get(Db), app.get(Clock).now());
  await app.listen(0, "127.0.0.1");

  const { port } = app.getHttpServer().address() as AddressInfo;
  // Electron은 표준 출력에서 이 한 줄(JSON)을 찾아 포트를 알아낸다.
  process.stdout.write(`${JSON.stringify({ event: "ready", port })}\n`);

  // 부모(Electron)가 끝나 표준 입력이 닫히면 함께 종료한다.
  process.stdin.once("end", () => void app.close());
  process.stdin.resume();
}

await bootstrap();
