import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** src/db/migrations (빌드 뒤에는 dist/db/migrations)의 SQL을 번호 순서로 읽는다. */
export const MIGRATIONS_DIR = join(import.meta.dirname, "..", "db", "migrations");

export function loadMigrations(dir: string = MIGRATIONS_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8"));
}
