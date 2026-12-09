import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Db } from "./db.js";
import { loadMigrations } from "./migrations.js";

describe("Db", () => {
  let dir: string;
  let db: Db;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "roby-db-"));
    db = new Db(join(dir, "test.db"));
  });
  afterEach(() => {
    db.onApplicationShutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  it("001~003 마이그레이션을 두 번 실행해도 user_version은 3이고 오류가 없다", () => {
    const files = loadMigrations();
    expect(files).toHaveLength(3);
    db.migrate(files);
    db.migrate(files);
    expect(db.conn.pragma("user_version", { simple: true })).toBe(3);
  });

  it("DB가 앱보다 새 버전이면 시작하지 않는다", () => {
    db.migrate(loadMigrations());
    expect(() => db.migrate(loadMigrations().slice(0, 1))).toThrow("newer");
  });

  it("tx 안에서 예외가 나면 되돌린다", () => {
    db.migrate(loadMigrations());
    expect(() =>
      db.tx(() => {
        db.conn.prepare("UPDATE app_counters SET value = 5 WHERE name = 'profile'").run();
        throw new Error("fail");
      }),
    ).toThrow("fail");
    expect(db.conn.prepare("SELECT value FROM app_counters WHERE name = 'profile'").get()).toEqual({ value: 0 });
  });

  it("tx 콜백이 Promise를 돌려주면 거부한다", () => {
    db.migrate(loadMigrations());
    expect(() => db.tx(() => Promise.resolve(1))).toThrow("synchronous");
  });
});
