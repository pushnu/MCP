import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Db } from "../core/db.js";
import type { ImportResponse } from "./responses.js";

/** calendar_imports 표. 결과에는 개수만 남긴다(주소·UID 같은 원문은 넣지 않는다). */
@Injectable()
export class ImportRepository {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Db.tx 안에서 부른다. 후보가 가리킬 행을 먼저 만든다. */
  insert(sourceRowId: number, origin: ImportResponse["origin"], now: number): { id: number; publicId: string } {
    const publicId = randomUUID();
    const { lastInsertRowid } = this.db.conn
      .prepare(
        "INSERT INTO calendar_imports(public_id, source_id, origin, result_json, created_at) VALUES (?, ?, ?, '{}', ?)",
      )
      .run(publicId, sourceRowId, origin, now);
    return { id: Number(lastInsertRowid), publicId };
  }

  saveResult(id: number, result: Record<string, number>): void {
    this.db.conn.prepare("UPDATE calendar_imports SET result_json = ? WHERE id = ?").run(JSON.stringify(result), id);
  }
}
