import { Inject, Injectable } from "@nestjs/common";
import { Db } from "./db.js";

/** app_counters 표: profileRevision, calendarRevision */
export type CounterName = "profile" | "calendar";

@Injectable()
export class CounterService {
  constructor(@Inject(Db) private readonly db: Db) {}

  get(name: CounterName): number {
    const row = this.db.conn.prepare("SELECT value FROM app_counters WHERE name = ?").get(name) as
      { value: number } | undefined;
    if (!row) throw new Error(`counter ${name} is missing`);
    return row.value;
  }

  /** 자료를 바꾸는 트랜잭션 안에서 부른다. 올린 뒤의 값을 돌려준다. */
  bump(name: CounterName): number {
    if (!this.db.conn.inTransaction) throw new Error("CounterService.bump must run inside Db.tx");
    const row = this.db.conn
      .prepare("UPDATE app_counters SET value = value + 1 WHERE name = ? RETURNING value")
      .get(name) as { value: number } | undefined;
    if (!row) throw new Error(`counter ${name} is missing`);
    return row.value;
  }
}
