import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import {
  candidateAad,
  eventAad,
  eventRevisionAad,
  type CandidateEnvelope,
  type EventEnvelope,
  type EventRevisionEnvelope,
} from "./envelopes.js";
import type { DbTime } from "./time.js";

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

/** 충돌·중복 검사에 쓰는 일정 값 (DB 행 번호 포함) */
export interface CheckEvent {
  id: number;
  publicId: string;
  kind: string;
  startUtc: number;
  endUtc: number;
  timeZone: string;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  title: string;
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

  /** 지우지 않은 일정 하나. 없거나 지웠으면 null */
  findActive(uuid: string): EventListRow | null {
    const r = this.db.conn.prepare(`${SELECT} WHERE e.public_id = ? AND e.deleted_at IS NULL`).get(uuid) as
      RawRow | undefined;
    return r ? this.toRow(r) : null;
  }

  /** 출처 항목에 연결된 일정: 항목의 linked_event_id 또는 그 항목의 후보에서 등록된 일정 (지운 일정 제외) */
  ofSourceItem(sourceItemId: number): CheckEvent[] {
    return this.checkEvents(
      `e.id IN (SELECT linked_event_id FROM calendar_source_items WHERE id = ?)
       OR e.origin_candidate_id IN (SELECT id FROM event_candidates WHERE source_item_id = ?)`,
      [sourceItemId, sourceItemId],
    );
  }

  /** 같은 출처(calendar_sources)에서 온, 종류·시작·종료가 같은 일정 (지운 일정 제외) */
  sameSourceAndTime(calendarSourceId: number, kind: string, startUtc: number, endUtc: number): CheckEvent[] {
    return this.checkEvents(
      `e.kind = ? AND e.start_utc = ? AND e.end_utc = ?
       AND (e.id IN (SELECT linked_event_id FROM calendar_source_items WHERE source_id = ? AND linked_event_id IS NOT NULL)
            OR e.origin_candidate_id IN (SELECT oc.id FROM event_candidates oc
                                           JOIN calendar_source_items osi ON osi.id = oc.source_item_id
                                          WHERE osi.source_id = ?))`,
      [kind, startUtc, endUtc, calendarSourceId, calendarSourceId],
    );
  }

  /** 기간과 겹치는 EVENT 종류 일정 (지운 일정 제외). 충돌 계산용 */
  overlappingEvents(from: number, to: number): CheckEvent[] {
    return this.checkEvents("e.kind = 'EVENT' AND e.start_utc < ? AND e.end_utc > ?", [to, from]);
  }

  private checkEvents(where: string, params: (string | number)[]): CheckEvent[] {
    const rows = this.db.conn
      .prepare(
        `SELECT e.id, e.public_id, e.revision, e.kind, e.start_utc, e.end_utc, e.time_zone, e.all_day_start_on,
                e.all_day_end_on, e.payload_ciphertext
           FROM calendar_events e WHERE e.deleted_at IS NULL AND (${where}) ORDER BY e.start_utc, e.id`,
      )
      .all(...params) as {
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
    }[];
    return rows.map((r) => ({
      id: r.id,
      publicId: r.public_id,
      kind: r.kind,
      startUtc: r.start_utc,
      endUtc: r.end_utc,
      timeZone: r.time_zone,
      allDayStartOn: r.all_day_start_on,
      allDayEndOn: r.all_day_end_on,
      title: this.crypto.openJson<EventEnvelope>(r.payload_ciphertext, eventAad(r.public_id, r.revision)).title,
    }));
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

  /** 새 일정(revision 1)을 넣고 행 번호를 돌려준다. Db.tx 안에서 부른다. */
  insert(e: {
    publicId: string;
    kind: string;
    envelope: EventEnvelope;
    time: DbTime;
    originCandidateRowId: number | null;
    now: number;
  }): number {
    const { lastInsertRowid } = this.db.conn
      .prepare(
        `INSERT INTO calendar_events(public_id, payload_ciphertext, start_utc, end_utc, time_zone, all_day_start_on,
                all_day_end_on, revision, kind, origin_candidate_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        e.publicId,
        this.crypto.sealJson(e.envelope, eventAad(e.publicId, 1)),
        e.time.startUtc,
        e.time.endUtc,
        e.time.timeZone,
        e.time.allDayStartOn,
        e.time.allDayEndOn,
        e.kind,
        e.originCandidateRowId,
        e.now,
        e.now,
      );
    return Number(lastInsertRowid);
  }

  /**
   * 바뀌기 전 상태를 이력에 남긴다(H-03·H-04). revision은 바뀌기 전 버전. Db.tx 안에서 부른다.
   * causedByCandidateRowId: 변경·취소 안내 후보에서 왔으면 그 후보 행 번호
   */
  saveRevision(e: EventListRow, causedByCandidateRowId: number | null, now: number): void {
    const state: EventRevisionEnvelope = {
      title: e.envelope.title,
      location: e.envelope.location,
      description: e.envelope.description,
      kind: e.kind,
      startUtc: e.startUtc,
      endUtc: e.endUtc,
      timeZone: e.timeZone,
      allDayStartOn: e.allDayStartOn,
      allDayEndOn: e.allDayEndOn,
    };
    this.db.conn
      .prepare(
        `INSERT INTO calendar_event_revisions(event_id, revision, previous_state_ciphertext, caused_by_candidate_id,
                replaced_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        e.id,
        e.revision,
        this.crypto.sealJson(state, eventRevisionAad(e.publicId, e.revision)),
        causedByCandidateRowId,
        now,
      );
  }

  /**
   * 일정을 revision+1로 바꾼다. revision이 그대로이고 지우지 않은 일정만 바꾸며, 바꿨으면 true. Db.tx 안에서 부른다.
   */
  update(e: {
    id: number;
    publicId: string;
    revision: number;
    kind: string;
    envelope: EventEnvelope;
    time: DbTime;
    now: number;
  }): boolean {
    const next = e.revision + 1;
    const { changes } = this.db.conn
      .prepare(
        `UPDATE calendar_events SET payload_ciphertext = ?, start_utc = ?, end_utc = ?, time_zone = ?,
                all_day_start_on = ?, all_day_end_on = ?, kind = ?, revision = ?, updated_at = ?
          WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
      )
      .run(
        this.crypto.sealJson(e.envelope, eventAad(e.publicId, next)),
        e.time.startUtc,
        e.time.endUtc,
        e.time.timeZone,
        e.time.allDayStartOn,
        e.time.allDayEndOn,
        e.kind,
        next,
        e.now,
        e.id,
        e.revision,
      );
    return changes === 1;
  }

  /**
   * 소프트 삭제: deleted_at을 넣고 revision+1. 봉투는 새 버전의 AAD로 다시 봉인한다. 바꿨으면 true. Db.tx 안에서 부른다.
   * 행은 지우지 않는다(이력·출처·후보가 참조한다).
   */
  softDelete(e: EventListRow, now: number): boolean {
    const next = e.revision + 1;
    const { changes } = this.db.conn
      .prepare(
        `UPDATE calendar_events SET payload_ciphertext = ?, revision = ?, deleted_at = ?, updated_at = ?
          WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
      )
      .run(this.crypto.sealJson(e.envelope, eventAad(e.publicId, next)), next, now, now, e.id, e.revision);
    return changes === 1;
  }

  /** 이 일정에 이어 둔 출처 항목의 연결을 끊는다. 다시 수집하면 새 후보로 제안되게 한다(H-04). */
  unlinkSourceItems(eventRowId: number): void {
    this.db.conn
      .prepare("UPDATE calendar_source_items SET linked_event_id = NULL WHERE linked_event_id = ?")
      .run(eventRowId);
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
