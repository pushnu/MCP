import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import {
  candidateAad,
  eventAad,
  lastCheckAad,
  type CandidateEnvelope,
  type EventEnvelope,
  type LastCheckEnvelope,
} from "./envelopes.js";
import type { DbTime } from "./time.js";

/** 지워지지 않은 로컬 일정 한 건 (현재 값) */
export interface EventRow {
  publicId: string;
  revision: number;
  kind: string;
  startUtc: number;
  endUtc: number;
  timeZone: string;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  envelope: EventEnvelope;
}

/** API 상태 → DB 상태 (002: REGISTERED = applied 또는 linked_duplicate) */
export const DB_STATUS: Record<string, string[]> = {
  PENDING_REVIEW: ["pending"],
  EXCLUDED: ["dismissed"],
  REGISTERED: ["applied", "linked_duplicate"],
};

export interface CandidateFilter {
  dbStatuses: string[];
  analysisUuid?: string;
  sourceUuid?: string;
  importUuid?: string;
  kind?: string;
  from?: number;
  to?: number;
  needsConfirmation?: boolean;
}

/** G-06 충돌·중복 검사에 쓰는 후보 값 (DB 행 번호 포함) */
export interface CheckCandidate {
  id: number;
  publicId: string;
  revision: number;
  kind: string;
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  status: string;
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  confirmationReasons: string[];
  title: string;
  location: string | null;
  description: string | null;
  externalUid: string | null;
  sourceItemId: number;
  calendarSourceId: number;
  targetEventId: number | null;
  resultEventUuid: string | null;
}

/** 사용자 수정(G-05) 저장 값. revision은 수정 전 버전 */
export interface CandidateUpdate {
  id: number;
  publicId: string;
  revision: number;
  kind: string;
  envelope: CandidateEnvelope;
  time: DbTime;
  status: string;
  reviewedAt: number | null;
  confirmationReasons: string[];
  now: number;
}

/** 복호화한 후보 한 행과 출처·일정의 public_id */
export interface CandidateRow {
  id: number;
  publicId: string;
  revision: number;
  kind: string;
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  envelope: CandidateEnvelope;
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  status: string;
  reviewedAt: number | null;
  confirmationReasons: string[];
  lastCheck: LastCheckEnvelope | null;
  createdAt: number;
  analysisUuid: string | null;
  importUuid: string | null;
  importOrigin: string | null;
  sourceUuid: string | null;
  targetEventUuid: string | null;
  resultEventUuid: string | null;
}

interface RawRow {
  id: number;
  public_id: string;
  revision: number;
  kind: string;
  change_type: "CREATE" | "UPDATE" | "CANCEL";
  payload_ciphertext: Buffer;
  start_utc: number | null;
  end_utc: number | null;
  time_zone: string | null;
  all_day_start_on: string | null;
  all_day_end_on: string | null;
  status: string;
  reviewed_at: number | null;
  confirmation_reasons: string;
  last_check_ciphertext: Buffer | null;
  created_at: number;
  analysis_uuid: string | null;
  import_uuid: string | null;
  import_origin: string | null;
  source_uuid: string | null;
  target_event_uuid: string | null;
  result_event_uuid: string | null;
}

/**
 * 일정 후보 읽기. 출처·분석·수집 작업·일정은 public_id만 함께 읽는다(값은 열지 않는다).
 * 후보 저장은 수집(C-04 CandidateIngestService)이 한다.
 */
@Injectable()
export class CandidateRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  list(filter: CandidateFilter, after: [number, number] | null, limit: number): CandidateRow[] {
    const where = [`c.status IN (SELECT value FROM json_each(?))`];
    const params: (string | number)[] = [JSON.stringify(filter.dbStatuses)];
    const add = (sql: string, value: string | number | undefined) => {
      if (value === undefined) return;
      where.push(sql);
      params.push(value);
    };
    add("a.public_id = ?", filter.analysisUuid);
    add("COALESCE(sa.public_id, si.public_id) = ?", filter.sourceUuid);
    add("i.public_id = ?", filter.importUuid);
    add("c.kind = ?", filter.kind);
    // 시각 조건이 있으면 시간이 없는 후보는 나오지 않는다.
    add("c.start_utc >= ?", filter.from);
    add("c.start_utc <= ?", filter.to);
    if (filter.needsConfirmation !== undefined) {
      where.push(filter.needsConfirmation ? "c.confirmation_reasons <> '[]'" : "c.confirmation_reasons = '[]'");
    }
    if (after) {
      where.push("(c.created_at < ? OR (c.created_at = ? AND c.id < ?))");
      params.push(after[0], after[0], after[1]);
    }
    const rows = this.db.conn
      .prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY c.created_at DESC, c.id DESC LIMIT ?`)
      .all(...params, limit) as RawRow[];
    return rows.map((r) => this.toRow(r));
  }

  /** 후보 하나. 없으면 null */
  findOne(uuid: string): CandidateRow | null {
    const r = this.db.conn.prepare(`${SELECT} WHERE c.public_id = ?`).get(uuid) as RawRow | undefined;
    return r ? this.toRow(r) : null;
  }

  /** 검토 전(pending) 후보들. 충돌 목록의 제목·시각을 지금 값으로 읽을 때 쓴다. */
  findPending(uuids: string[]): CandidateRow[] {
    if (uuids.length === 0) return [];
    const rows = this.db.conn
      .prepare(`${SELECT} WHERE c.status = 'pending' AND c.public_id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(uuids)) as RawRow[];
    return rows.map((r) => this.toRow(r));
  }

  history(uuid: string): { revision: number; changedBy: "USER" | "SYSTEM"; changedAt: number }[] {
    return this.db.conn
      .prepare(
        `SELECT h.revision, h.changed_by AS changedBy, h.changed_at AS changedAt
           FROM event_candidate_history h JOIN event_candidates c ON c.id = h.candidate_id
          WHERE c.public_id = ? ORDER BY h.revision`,
      )
      .all(uuid) as { revision: number; changedBy: "USER" | "SYSTEM"; changedAt: number }[];
  }

  /** 지워지지 않은 일정들의 현재 값. 지워졌거나 없으면 빠진다. */
  activeEvents(uuids: string[]): EventRow[] {
    if (uuids.length === 0) return [];
    const rows = this.db.conn
      .prepare(
        `SELECT public_id, revision, kind, start_utc, end_utc, time_zone, all_day_start_on, all_day_end_on, payload_ciphertext
           FROM calendar_events WHERE deleted_at IS NULL AND public_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(uuids)) as {
      public_id: string;
      revision: number;
      kind: string;
      start_utc: number;
      end_utc: number;
      time_zone: string;
      all_day_start_on: string | null;
      all_day_end_on: string | null;
      payload_ciphertext: Buffer;
    }[];
    return rows.map((r) => ({
      publicId: r.public_id,
      revision: r.revision,
      kind: r.kind,
      startUtc: r.start_utc,
      endUtc: r.end_utc,
      timeZone: r.time_zone,
      allDayStartOn: r.all_day_start_on,
      allDayEndOn: r.all_day_end_on,
      envelope: this.crypto.openJson<EventEnvelope>(r.payload_ciphertext, eventAad(r.public_id, r.revision)),
    }));
  }

  /** G-06 검사에 쓰는 후보 값. 없는 ID는 빠진다. */
  findForCheck(uuids: string[]): CheckCandidate[] {
    if (uuids.length === 0) return [];
    const rows = this.db.conn
      .prepare(
        `SELECT c.id, c.public_id, c.revision, c.kind, c.change_type, c.status, c.start_utc, c.end_utc, c.time_zone,
                c.all_day_start_on, c.all_day_end_on, c.confirmation_reasons, c.payload_ciphertext, c.source_item_id,
                s.source_id AS calendar_source_id, c.target_event_id, re.public_id AS result_event_uuid
           FROM event_candidates c
           JOIN calendar_source_items s ON s.id = c.source_item_id
           LEFT JOIN calendar_events re ON re.id = c.result_event_id
          WHERE c.public_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(uuids)) as {
      id: number;
      public_id: string;
      revision: number;
      kind: string;
      change_type: "CREATE" | "UPDATE" | "CANCEL";
      status: string;
      start_utc: number | null;
      end_utc: number | null;
      time_zone: string | null;
      all_day_start_on: string | null;
      all_day_end_on: string | null;
      confirmation_reasons: string;
      payload_ciphertext: Buffer;
      source_item_id: number;
      calendar_source_id: number;
      target_event_id: number | null;
      result_event_uuid: string | null;
    }[];
    return rows.map((r) => {
      const envelope = this.crypto.openJson<CandidateEnvelope>(
        r.payload_ciphertext,
        candidateAad(r.public_id, r.revision),
      );
      return {
        id: r.id,
        publicId: r.public_id,
        revision: r.revision,
        kind: r.kind,
        changeType: r.change_type,
        status: r.status,
        startUtc: r.start_utc,
        endUtc: r.end_utc,
        timeZone: r.time_zone,
        allDayStartOn: r.all_day_start_on,
        allDayEndOn: r.all_day_end_on,
        confirmationReasons: JSON.parse(r.confirmation_reasons) as string[],
        title: envelope.title,
        location: envelope.location,
        description: envelope.description,
        externalUid: envelope.externalUid,
        sourceItemId: r.source_item_id,
        calendarSourceId: r.calendar_source_id,
        targetEventId: r.target_event_id,
        resultEventUuid: r.result_event_uuid,
      };
    });
  }

  /** 마지막 검사 결과 저장(G-06). 후보 revision은 올리지 않는다. */
  saveLastCheck(id: number, publicId: string, revision: number, check: LastCheckEnvelope): void {
    this.db.conn
      .prepare("UPDATE event_candidates SET last_check_ciphertext = ? WHERE id = ? AND revision = ?")
      .run(this.crypto.sealJson(check, lastCheckAad(publicId, revision)), id, revision);
  }

  /** G-07: 직접 쓴 일정의 출처(calendar_sources kind 'api', source_key 'manual'). 없으면 만든다. Db.tx 안에서 부른다. */
  manualSourceId(): number {
    const c = this.db.conn;
    c.prepare(
      "INSERT INTO calendar_sources(kind, source_key) VALUES ('api', 'manual') ON CONFLICT(kind, source_key) DO NOTHING",
    ).run();
    return (
      c.prepare("SELECT id FROM calendar_sources WHERE kind = 'api' AND source_key = 'manual'").get() as { id: number }
    ).id;
  }

  /** G-07: 직접 만든 후보의 첫 이력은 사용자가 쓴 것이다. 수집 저장은 SYSTEM으로 적는다. Db.tx 안에서 부른다. */
  markCreatedByUser(uuid: string): void {
    this.db.conn
      .prepare(
        `UPDATE event_candidate_history SET changed_by = 'USER'
          WHERE revision = 1 AND candidate_id = (SELECT id FROM event_candidates WHERE public_id = ?)`,
      )
      .run(uuid);
  }

  /** 후보가 그 출처 항목의 최신 버전(calendar_source_items.latest_version_key)인지 */
  isLatestVersion(id: number): boolean {
    const r = this.db.conn
      .prepare(
        `SELECT c.version_key = s.latest_version_key AS latest
           FROM event_candidates c JOIN calendar_source_items s ON s.id = c.source_item_id
          WHERE c.id = ?`,
      )
      .get(id) as { latest: number | null } | undefined;
    return r?.latest === 1;
  }

  /**
   * 사용자 수정 저장(G-05). 새 revision의 AAD로 다시 암호화하고 마지막 검사 결과를 지운다.
   * 이력도 함께 남긴다. revision이 이미 바뀌었으면 false
   */
  updateByUser(u: CandidateUpdate): boolean {
    const { changes } = this.db.conn
      .prepare(
        `UPDATE event_candidates
            SET revision = ?, kind = ?, payload_ciphertext = ?, start_utc = ?, end_utc = ?, time_zone = ?,
                all_day_start_on = ?, all_day_end_on = ?, status = ?, reviewed_at = ?, confirmation_reasons = ?,
                last_check_ciphertext = NULL
          WHERE id = ? AND revision = ?`,
      )
      .run(
        u.revision + 1,
        u.kind,
        this.crypto.sealJson(u.envelope, candidateAad(u.publicId, u.revision + 1)),
        u.time.startUtc,
        u.time.endUtc,
        u.time.timeZone,
        u.time.allDayStartOn,
        u.time.allDayEndOn,
        u.status,
        u.reviewedAt,
        JSON.stringify(u.confirmationReasons),
        u.id,
        u.revision,
      );
    if (changes !== 1) return false;
    this.db.conn
      .prepare(
        "INSERT INTO event_candidate_history(candidate_id, revision, changed_by, changed_at) VALUES (?, ?, 'USER', ?)",
      )
      .run(u.id, u.revision + 1, u.now);
    return true;
  }

  private toRow(r: RawRow): CandidateRow {
    return {
      id: r.id,
      publicId: r.public_id,
      revision: r.revision,
      kind: r.kind,
      changeType: r.change_type,
      envelope: this.crypto.openJson<CandidateEnvelope>(r.payload_ciphertext, candidateAad(r.public_id, r.revision)),
      startUtc: r.start_utc,
      endUtc: r.end_utc,
      timeZone: r.time_zone,
      allDayStartOn: r.all_day_start_on,
      allDayEndOn: r.all_day_end_on,
      status: r.status,
      reviewedAt: r.reviewed_at,
      confirmationReasons: JSON.parse(r.confirmation_reasons) as string[],
      lastCheck:
        r.last_check_ciphertext === null
          ? null
          : this.crypto.openJson<LastCheckEnvelope>(r.last_check_ciphertext, lastCheckAad(r.public_id, r.revision)),
      createdAt: r.created_at,
      analysisUuid: r.analysis_uuid,
      importUuid: r.import_uuid,
      importOrigin: r.import_origin,
      sourceUuid: r.source_uuid,
      targetEventUuid: r.target_event_uuid,
      resultEventUuid: r.result_event_uuid,
    };
  }

  /**
   * 등록 결과 저장(H-01): 후보를 applied(새 일정) 또는 linked_duplicate(기존 일정에 연결)로 바꾸고
   * 출처 항목을 그 일정에 연결한다. 후보 revision은 그대로다.
   */
  markRegistered(
    c: { id: number; sourceItemId: number },
    status: "applied" | "linked_duplicate",
    eventRowId: number,
    now: number,
  ): void {
    this.db.conn
      .prepare(
        "UPDATE event_candidates SET status = ?, result_event_id = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'",
      )
      .run(status, eventRowId, now, c.id);
    this.db.conn
      .prepare("UPDATE calendar_source_items SET linked_event_id = ? WHERE id = ?")
      .run(eventRowId, c.sourceItemId);
  }
}

const SELECT = `
  SELECT c.id, c.public_id, c.revision, c.kind, c.change_type, c.payload_ciphertext, c.start_utc, c.end_utc,
         c.time_zone, c.all_day_start_on, c.all_day_end_on, c.status, c.reviewed_at, c.confirmation_reasons,
         c.last_check_ciphertext, c.created_at,
         a.public_id AS analysis_uuid, i.public_id AS import_uuid, i.origin AS import_origin,
         COALESCE(sa.public_id, si.public_id) AS source_uuid,
         te.public_id AS target_event_uuid, re.public_id AS result_event_uuid
    FROM event_candidates c
    LEFT JOIN analyses a ON a.id = c.analysis_id
    LEFT JOIN sources sa ON sa.id = a.source_id
    LEFT JOIN calendar_imports i ON i.id = c.import_id
    LEFT JOIN sources si ON si.id = i.source_id
    LEFT JOIN calendar_events te ON te.id = c.target_event_id
    LEFT JOIN calendar_events re ON re.id = c.result_event_id`;
