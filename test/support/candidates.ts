import { randomUUID } from "node:crypto";
import { candidateAad, type CandidateEnvelope } from "../../src/calendar/envelopes.js";
import { FieldCrypto } from "../../src/core/field-crypto.js";
import { DEMO_MAIL, startAnalysis, waitForAnalysis } from "./analysis.js";
import type { TestApp } from "./test-app.js";

export interface DemoCandidates {
  analysisId: string;
  sourceId: string;
  /** 12/4 18:00 마감 */
  deadline: string;
  /** 12/5 14:00~17:00 교육 */
  event: string;
}

/** 시연 메일을 분석해 후보 두 개를 만든다. 매번 다른 출처가 되도록 본문 끝에 임의 값을 붙인다. */
export async function demoCandidates(t: TestApp): Promise<DemoCandidates> {
  const { analysisId, sourceId } = await startAnalysis(t, `${DEMO_MAIL}\n\n${randomUUID()}`);
  const status = await waitForAnalysis(t, analysisId);
  if (status !== "SUCCEEDED") throw new Error(`analysis ${status}`);
  const rows = t.db.conn
    .prepare(
      `SELECT c.public_id, c.kind FROM event_candidates c JOIN analyses a ON a.id = c.analysis_id
        WHERE a.public_id = ? ORDER BY c.id`,
    )
    .all(analysisId.slice(4)) as { public_id: string; kind: string }[];
  const byKind = (k: string) => `CND_${rows.find((r) => r.kind === k)!.public_id}`;
  return { analysisId, sourceId, deadline: byKind("DEADLINE"), event: byKind("EVENT") };
}

/** 후보의 DB 행 번호 */
export const candidateRowId = (t: TestApp, candidateId: string): number =>
  (t.db.conn.prepare("SELECT id FROM event_candidates WHERE public_id = ?").get(candidateId.slice(4)) as { id: number })
    .id;

/** 후보 봉투를 고쳐 같은 revision으로 다시 암호화한다(외부 UID 등 API로 바꿀 수 없는 값). */
export function rewriteEnvelope(t: TestApp, candidateId: string, patch: Partial<CandidateEnvelope>): void {
  const uuid = candidateId.slice(4);
  const row = t.db.conn
    .prepare("SELECT revision, payload_ciphertext FROM event_candidates WHERE public_id = ?")
    .get(uuid) as { revision: number; payload_ciphertext: Buffer };
  const crypto = t.app.get(FieldCrypto);
  const aad = candidateAad(uuid, row.revision);
  const envelope = { ...crypto.openJson<CandidateEnvelope>(row.payload_ciphertext, aad), ...patch };
  t.db.conn
    .prepare("UPDATE event_candidates SET payload_ciphertext = ? WHERE public_id = ?")
    .run(crypto.sealJson(envelope, aad), uuid);
}

/**
 * 같은 출처(calendar_sources)의 다른 항목으로 후보를 복제한다. 시각·종류·봉투가 같다.
 * 같은 출처의 같은 시간 후보(SAME_SOURCE_AND_TIME)를 만들 때 쓴다. CND_… 를 돌려준다.
 */
export function cloneCandidate(t: TestApp, candidateId: string): string {
  const c = t.db.conn;
  const src = c
    .prepare(
      `SELECT c.*, s.source_id AS calendar_source_id FROM event_candidates c
         JOIN calendar_source_items s ON s.id = c.source_item_id WHERE c.public_id = ?`,
    )
    .get(candidateId.slice(4)) as Record<string, unknown> & {
    id: number;
    revision: number;
    payload_ciphertext: Buffer;
    calendar_source_id: number;
  };
  const crypto = t.app.get(FieldCrypto);
  const envelope = crypto.openJson<CandidateEnvelope>(
    src.payload_ciphertext,
    candidateAad(candidateId.slice(4), src.revision),
  );
  const itemKey = `clone-${randomUUID()}`;
  const item = c
    .prepare("INSERT INTO calendar_source_items(source_id, item_key, latest_version_key) VALUES (?, ?, 'v1')")
    .run(src.calendar_source_id, itemKey);
  const publicId = randomUUID();
  const { lastInsertRowid } = c
    .prepare(
      `INSERT INTO event_candidates(public_id, source_item_id, version_key, payload_ciphertext, start_utc, end_utc,
              time_zone, all_day_start_on, all_day_end_on, kind, change_type, confirmation_reasons, analysis_id,
              import_id, created_at)
       SELECT ?, ?, 'v1', ?, start_utc, end_utc, time_zone, all_day_start_on, all_day_end_on, kind, change_type,
              confirmation_reasons, analysis_id, import_id, created_at
         FROM event_candidates WHERE id = ?`,
    )
    .run(publicId, item.lastInsertRowid, crypto.sealJson(envelope, candidateAad(publicId, 1)), src.id);
  c.prepare(
    "INSERT INTO event_candidate_history(candidate_id, revision, changed_by, changed_at) VALUES (?, 1, 'SYSTEM', 1)",
  ).run(lastInsertRowid);
  return `CND_${publicId}`;
}
