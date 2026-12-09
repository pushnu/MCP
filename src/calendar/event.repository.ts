import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { candidateAad, eventAad, type CandidateEnvelope, type EventEnvelope } from "./envelopes.js";

/** 목록에 쓰는 일정 한 행. 후보에서 온 일정은 후보·출처의 public_id와 externalUid를 함께 읽는다. */
export interface EventListRow {
  id: number;
  publicId: string;
  revision: number;
  kind: string;
  startUtc: number;
  endUtc: number;
  timeZone: string;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  envelope: EventEnvelope;
  createdAt: number;
  updatedAt: number;
  originCandidateUuid: string | null;
  originSourceUuid: string | null;
  originExternalUid: string | null;
}

export interface EventFilter {
  /** 초 단위 UTC. start_utc < to AND end_utc > from */
  from: number;
  to: number;
  kind?: string;
}

interface RawRow {
  id: number;
  public_id: string;
  revision: number;
  kind: string;
  start_utc: number;
  end_utc: number;
  time_zone: string;
  all_day_start_on: string | null;
  all_day_end_on: string | null;
  payload_ciphertext: Buffer;
  created_at: number;
  updated_at: number;
  candidate_uuid: string | null;
  candidate_revision: number | null;
  candidate_payload: Buffer | null;
  source_uuid: string | null;
}

/** 로컬 일정(calendar_events) 읽기. 지운 일정(deleted_at)은 빼고 읽는다. */
@Injectable()
export class EventRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** 기간과 겹치는 일정. 정렬은 start_utc, id 오름차순 */
  findPage(filter: EventFilter, after: [number, number] | null, limit: number): EventListRow[] {
    const where = ["e.deleted_at IS NULL", "e.start_utc < ?", "e.end_utc > ?"];
    const params: (string | number)[] = [filter.to, filter.from];
    if (filter.kind !== undefined) {
      where.push("e.kind = ?");
      params.push(filter.kind);
    }
    if (after) {
      where.push("(e.start_utc > ? OR (e.start_utc = ? AND e.id > ?))");
      params.push(after[0], after[0], after[1]);
    }
    const rows = this.db.conn
      .prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY e.start_utc, e.id LIMIT ?`)
      .all(...params, limit) as RawRow[];
    return rows.map((r) => this.toRow(r));
  }

  private toRow(r: RawRow): EventListRow {
    const candidate =
      r.candidate_uuid === null || r.candidate_payload === null || r.candidate_revision === null
        ? null
        : this.crypto.openJson<CandidateEnvelope>(
            r.candidate_payload,
            candidateAad(r.candidate_uuid, r.candidate_revision),
          );
    return {
      id: r.id,
      publicId: r.public_id,
      revision: r.revision,
      kind: r.kind,
      startUtc: r.start_utc,
      endUtc: r.end_utc,
      timeZone: r.time_zone,
      allDayStartOn: r.all_day_start_on,
      allDayEndOn: r.all_day_end_on,
      envelope: this.crypto.openJson<EventEnvelope>(r.payload_ciphertext, eventAad(r.public_id, r.revision)),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      originCandidateUuid: r.candidate_uuid,
      originSourceUuid: r.source_uuid,
      originExternalUid: candidate?.externalUid ?? null,
    };
  }
}

const SELECT = `
  SELECT e.id, e.public_id, e.revision, e.kind, e.start_utc, e.end_utc, e.time_zone, e.all_day_start_on,
         e.all_day_end_on, e.payload_ciphertext, e.created_at, e.updated_at,
         c.public_id AS candidate_uuid, c.revision AS candidate_revision, c.payload_ciphertext AS candidate_payload,
         COALESCE(sa.public_id, si.public_id) AS source_uuid
    FROM calendar_events e
    LEFT JOIN event_candidates c ON c.id = e.origin_candidate_id
    LEFT JOIN analyses a ON a.id = c.analysis_id
    LEFT JOIN sources sa ON sa.id = a.source_id
    LEFT JOIN calendar_imports i ON i.id = c.import_id
    LEFT JOIN sources si ON si.id = i.source_id`;
