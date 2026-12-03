import type { Db } from "./db.js";
import { loadMigrations } from "./migrations.js";

/**
 * 시작 때 DB 준비 (01 공통 설계 4장).
 * 1. 001·002 마이그레이션  2. 진행 중이던 분석을 FAILED(INTERRUPTED)로 정리
 * 마이그레이션 전 백업은 main.ts가 한다. 양식 파일 검사는 D-01에서 더한다.
 */
export function prepareDatabase(db: Db, now: number): void {
  db.migrate(loadMigrations());
  db.tx(() => {
    db.conn
      .prepare(
        `UPDATE analyses SET status = 'FAILED', error_code = 'INTERRUPTED', completed_at = ?
          WHERE status IN ('QUEUED', 'PROCESSING')`,
      )
      .run(now);
  });
}
