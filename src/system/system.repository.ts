import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import type { GoogleConnectorStatus } from "./responses.js";

/** A-01이 읽는 값만 둔다. 쓰기는 하지 않는다. */
@Injectable()
export class SystemRepository {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** PRAGMA user_version */
  schemaVersion(): number {
    return this.db.conn.pragma("user_version", { simple: true }) as number;
  }

  /** vault_meta 행이 있으면 최초 설정이 끝난 것이다. */
  vaultInitialized(): boolean {
    return this.db.conn.prepare("SELECT 1 FROM vault_meta WHERE id = 1").get() !== undefined;
  }

  /** connectors 행은 002 마이그레이션이 만든다. 없으면 DB가 깨진 것이므로 500으로 끝낸다. */
  googleStatus(): GoogleConnectorStatus {
    const row = this.db.conn.prepare("SELECT status FROM connectors WHERE connector_id = ?").get("google") as
      { status: GoogleConnectorStatus } | undefined;
    if (!row) throw new Error("google connector row missing");
    return row.status;
  }
}
