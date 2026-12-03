import { Inject, Injectable, OnApplicationShutdown } from "@nestjs/common";
import Database from "better-sqlite3";

export const DB_PATH = Symbol("DB_PATH");

@Injectable()
export class Db implements OnApplicationShutdown {
  readonly conn: Database.Database;

  constructor(@Inject(DB_PATH) path: string) {
    this.conn = new Database(path);
    this.conn.pragma("foreign_keys = ON");
    this.conn.pragma("journal_mode = WAL");
    this.conn.pragma("secure_delete = ON");
    this.conn.pragma("busy_timeout = 3000");
  }

  /** BEGIN IMMEDIATE. 콜백 안에서는 await를 쓰지 않는다. 이미 트랜잭션 안이면 그대로 합류한다. */
  tx<T>(fn: () => T): T {
    if (this.conn.inTransaction) return fn();
    return this.conn
      .transaction(() => {
        const result = fn();
        if (result instanceof Promise) throw new Error("tx callback must be synchronous");
        return result;
      })
      .immediate();
  }

  /** files: 번호 순서의 SQL 전문. files[0]을 실행하면 user_version이 1이 된다. */
  migrate(files: string[]): void {
    const current = () => this.conn.pragma("user_version", { simple: true }) as number;
    if (current() > files.length) throw new Error("DB schema is newer than this app");
    for (let v = current(); v < files.length; v++) {
      try {
        this.conn.exec(files[v]!);
      } catch (e) {
        if (this.conn.inTransaction) this.conn.exec("ROLLBACK");
        throw e;
      }
      if (current() !== v + 1) throw new Error(`migration ${v + 1} did not set user_version`);
    }
  }

  onApplicationShutdown(): void {
    this.conn.close();
  }
}
