import type { DynamicModule, INestApplication, Type } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppModule } from "../../src/app.module.js";
import { configureApp } from "../../src/configure-app.js";
import { Clock } from "../../src/core/clock.js";
import { Db } from "../../src/core/db.js";
import { KeyStore } from "../../src/core/key-store.js";
import { prepareDatabase } from "../../src/core/startup.js";

export const TEST_TOKEN = "test-session-token-0123456789abcdef";
export const AUTH = { Authorization: `Bearer ${TEST_TOKEN}` };

/** 시각을 고정한 Clock. 시험에서 clock.value를 바꿔 시간을 움직인다. */
export class FixedClock extends Clock {
  value = 1_796_000_000; // 2026-11-30T... UTC

  override now(): number {
    return this.value;
  }
}

export interface TestApp {
  app: INestApplication;
  db: Db;
  keys: KeyStore;
  clock: FixedClock;
  /** 무작위 DEK로 보관함을 연다 (A-03을 거치지 않는 시험용). */
  unlock(): void;
  close(): Promise<void>;
}

/**
 * 임시 폴더의 파일 DB에 001·002를 실행하고 main.ts와 같은 configureApp을 쓴다.
 * controllers: 이 시험에서만 쓰는 Controller (공통 동작 시험용)
 * imports: 이 시험에서만 더하는 모듈 (가짜 AI 제공자처럼 전역으로 내보내는 것)
 * overrides: 이 시험에서만 바꿀 provider 값 (양식 파일 폴더처럼)
 * seed: 마이그레이션 뒤, 앱 시작(init) 전에 DB에 넣을 자료 (시작 검사 시험용)
 */
export async function createTestApp(
  options: {
    controllers?: Type[];
    imports?: (Type | DynamicModule)[];
    overrides?: [token: string | symbol | Type, value: unknown][];
    seed?: (db: Db) => void;
  } = {},
): Promise<TestApp> {
  const dir = mkdtempSync(join(tmpdir(), "roby-test-"));
  const clock = new FixedClock();
  const builder = Test.createTestingModule({
    imports: [
      AppModule.forRoot({ dbPath: join(dir, "test.db"), sessionToken: TEST_TOKEN }),
      ...(options.imports ?? []),
    ],
    controllers: options.controllers ?? [],
  })
    .overrideProvider(Clock)
    .useValue(clock);
  for (const [token, value] of options.overrides ?? []) builder.overrideProvider(token).useValue(value);
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  const db = app.get(Db);
  try {
    prepareDatabase(db, clock.now());
    options.seed?.(db);
    await app.init();
  } catch (error) {
    // 시작에 실패해도 임시 폴더를 남기지 않는다.
    await app.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  const keys = app.get(KeyStore);

  return {
    app,
    db,
    keys,
    clock,
    unlock: () => keys.open(randomBytes(32)),
    close: async () => {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
