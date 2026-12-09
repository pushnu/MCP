import { randomUUID } from "node:crypto";
import { eventAad } from "../../src/calendar/envelopes.js";
import { FieldCrypto } from "../../src/core/field-crypto.js";
import type { TestApp } from "./test-app.js";

/** ISO 8601(오프셋 포함) → 초 단위 UTC */
export const utc = (iso: string): number => Date.parse(iso) / 1000;

export interface SeedEvent {
  title: string;
  start: number;
  end: number;
  kind?: "DEADLINE" | "EVENT" | "REMINDER";
  timeZone?: string;
  allDayStartOn?: string | null;
  allDayEndOn?: string | null;
  location?: string | null;
  description?: string | null;
  revision?: number;
  originCandidateRowId?: number | null;
  deletedAt?: number | null;
  createdAt?: number;
}

/** 로컬 일정 한 건을 암호화해 넣는다(시드 일정, H-01 전 시험용). EVT_… 를 돌려준다. */
export function insertEvent(t: TestApp, e: SeedEvent): string {
  const publicId = randomUUID();
  const revision = e.revision ?? 1;
  const payload = t.app
    .get(FieldCrypto)
    .sealJson(
      { title: e.title, location: e.location ?? null, description: e.description ?? null },
      eventAad(publicId, revision),
    );
  const createdAt = e.createdAt ?? t.clock.now();
  t.db.conn
    .prepare(
      `INSERT INTO calendar_events(public_id, payload_ciphertext, start_utc, end_utc, time_zone, all_day_start_on,
              all_day_end_on, revision, kind, origin_candidate_id, deleted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      publicId,
      payload,
      e.start,
      e.end,
      e.timeZone ?? "Asia/Seoul",
      e.allDayStartOn ?? null,
      e.allDayEndOn ?? null,
      revision,
      e.kind ?? "EVENT",
      e.originCandidateRowId ?? null,
      e.deletedAt ?? null,
      createdAt,
      createdAt,
    );
  return `EVT_${publicId}`;
}
