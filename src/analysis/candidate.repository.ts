import { Inject, Injectable } from "@nestjs/common";
import { candidateAad, eventAad, type CandidateEnvelope, type EventEnvelope } from "../calendar/envelopes.js";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";

export interface ActiveEvent {
  id: number;
  publicId: string;
  kind: string;
  revision: number;
  startUtc: number;
  endUtc: number;
  timeZone: string;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
}

export interface CandidateSummary {
  publicId: string;
  kind: string;
  title: string;
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  confirmationReasons: string[];
}

export interface NewCandidate {
  publicId: string;
  sourceItemId: number;
  versionKey: string;
  envelope: CandidateEnvelope;
  kind: string;
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  targetEventId: number | null;
  baseEventRevision: number | null;
  confirmationReasons: string[];
  analysisRowId: number | null;
  importRowId: number | null;
  now: number;
}

/**
 * 일정 후보 저장(CandidateIngestService)과 대상 일정 찾기.
 * CalendarModule(G-03·H-02)이 생기면 일정 읽기는 그 Service 호출로 바꾼다. 지금은 일정을 읽기만 한다.
 */
@Injectable()
export class CandidateRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** 수집 항목을 만들거나 찾는다. */
  upsertItem(calendarSourceId: number, itemKey: string): { id: number; latestVersionKey: string | null } {
    const c = this.db.conn;
    c.prepare("INSERT INTO calendar_source_items(source_id, item_key) VALUES (?, ?) ON CONFLICT DO NOTHING").run(
      calendarSourceId,
      itemKey,
    );
    const r = c
      .prepare("SELECT id, latest_version_key FROM calendar_source_items WHERE source_id = ? AND item_key = ?")
      .get(calendarSourceId, itemKey) as { id: number; latest_version_key: string | null };
    return { id: r.id, latestVersionKey: r.latest_version_key };
  }

  setLatestVersion(itemId: number, versionKey: string): void {
    this.db.conn
      .prepare("UPDATE calendar_source_items SET latest_version_key = ? WHERE id = ?")
      .run(versionKey, itemId);
  }

  candidateByVersion(itemId: number, versionKey: string): string | null {
    const r = this.db.conn
      .prepare("SELECT public_id FROM event_candidates WHERE source_item_id = ? AND version_key = ?")
      .get(itemId, versionKey) as { public_id: string } | undefined;
    return r?.public_id ?? null;
  }

  /**
   * 이 버전의 후보가 일정에 반영됐지만 그 일정이 지워져 출처 항목의 연결이 끊겼는지(H-04).
   * 그렇다면 같은 내용을 다시 수집할 때 새 후보(#rN)로 제안한다. 취소 안내는 다시 제안하지 않는다.
   */
  reappearsAfterDelete(itemId: number, versionKey: string): boolean {
    const r = this.db.conn
      .prepare(
        `SELECT 1 FROM event_candidates c JOIN calendar_source_items s ON s.id = c.source_item_id
          WHERE c.source_item_id = ? AND c.version_key = ? AND c.status IN ('applied', 'linked_duplicate')
            AND c.change_type <> 'CANCEL' AND s.linked_event_id IS NULL`,
      )
      .get(itemId, versionKey);
    return r !== undefined;
  }

  /** 수집 항목의 앞뒤 비교 값(G-01·G-02). 없으면 null */
  latestOrder(itemId: number): string | null {
    const r = this.db.conn
      .prepare("SELECT latest_version_order FROM calendar_source_items WHERE id = ?")
      .get(itemId) as {
      latest_version_order: string | null;
    };
    return r.latest_version_order;
  }

  setLatestOrder(itemId: number, order: string): void {
    this.db.conn.prepare("UPDATE calendar_source_items SET latest_version_order = ? WHERE id = ?").run(order, itemId);
  }

  /** 수집 항목에 연결된, 지워지지 않은 일정과 그 제목·장소. 없으면 null */
  linkedActiveEvent(itemId: number): (ActiveEvent & { title: string; location: string | null }) | null {
    const r = this.db.conn
      .prepare(
        `SELECT e.id, e.public_id, e.kind, e.revision, e.start_utc, e.end_utc, e.time_zone, e.all_day_start_on,
                e.all_day_end_on, e.payload_ciphertext
           FROM calendar_source_items i JOIN calendar_events e ON e.id = i.linked_event_id
          WHERE i.id = ? AND e.deleted_at IS NULL`,
      )
      .get(itemId) as (EventRaw & { payload_ciphertext: Buffer }) | undefined;
    if (!r) return null;
    const payload = this.crypto.openJson<EventEnvelope>(r.payload_ciphertext, eventAad(r.public_id, r.revision));
    return { ...toActiveEvent(r), title: payload.title, location: payload.location };
  }

  /** 이 항목의 검토 전(pending) 후보를 제외(dismissed)로 바꾸고 그 public_id를 돌려준다. */
  dismissPending(itemId: number, now: number): string[] {
    const rows = this.db.conn
      .prepare("SELECT id, public_id FROM event_candidates WHERE source_item_id = ? AND status = 'pending'")
      .all(itemId) as { id: number; public_id: string }[];
    const update = this.db.conn.prepare(
      "UPDATE event_candidates SET status = 'dismissed', reviewed_at = ? WHERE id = ? AND status = 'pending'",
    );
    for (const r of rows) update.run(now, r.id);
    return rows.map((r) => r.public_id);
  }

  insert(c: NewCandidate): void {
    const { lastInsertRowid } = this.db.conn
      .prepare(
        `INSERT INTO event_candidates(public_id, source_item_id, version_key, payload_ciphertext, start_utc, end_utc, time_zone,
                                      all_day_start_on, all_day_end_on, target_event_id, base_event_revision, kind,
                                      change_type, confirmation_reasons, analysis_id, import_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        c.publicId,
        c.sourceItemId,
        c.versionKey,
        this.crypto.sealJson(c.envelope, candidateAad(c.publicId, 1)),
        c.startUtc,
        c.endUtc,
        c.timeZone,
        c.allDayStartOn,
        c.allDayEndOn,
        c.targetEventId,
        c.baseEventRevision,
        c.kind,
        c.changeType,
        JSON.stringify(c.confirmationReasons),
        c.analysisRowId,
        c.importRowId,
        c.now,
      );
    this.db.conn
      .prepare(
        "INSERT INTO event_candidate_history(candidate_id, revision, changed_by, changed_at) VALUES (?, 1, 'SYSTEM', ?)",
      )
      .run(lastInsertRowid, c.now);
  }

  /** C-05: 후보의 현재 값(현재 revision의 봉투). 없는 ID는 빠진다. 순서는 ids 순서다. */
  findSummaries(publicIds: string[]): CandidateSummary[] {
    if (publicIds.length === 0) return [];
    const rows = this.db.conn
      .prepare(
        `SELECT public_id, revision, kind, start_utc, end_utc, time_zone, confirmation_reasons, payload_ciphertext
           FROM event_candidates WHERE public_id IN (${publicIds.map(() => "?").join(", ")})`,
      )
      .all(...publicIds) as {
      public_id: string;
      revision: number;
      kind: string;
      start_utc: number | null;
      end_utc: number | null;
      time_zone: string | null;
      confirmation_reasons: string;
      payload_ciphertext: Buffer;
    }[];
    const byId = new Map(rows.map((r) => [r.public_id, r]));
    return publicIds.flatMap((id) => {
      const r = byId.get(id);
      if (!r) return [];
      return [
        {
          publicId: r.public_id,
          kind: r.kind,
          title: this.crypto.openJson<CandidateEnvelope>(r.payload_ciphertext, candidateAad(r.public_id, r.revision))
            .title,
          startUtc: r.start_utc,
          endUtc: r.end_utc,
          timeZone: r.time_zone,
          confirmationReasons: JSON.parse(r.confirmation_reasons) as string[],
        },
      ];
    });
  }

  /** 이 수집 출처들의 항목에 연결된, 지워지지 않은 일정 */
  activeEventsLinkedTo(calendarSourceIds: number[]): ActiveEvent[] {
    if (calendarSourceIds.length === 0) return [];
    const rows = this.db.conn
      .prepare(
        `SELECT DISTINCT e.id, e.public_id, e.kind, e.revision, e.start_utc, e.end_utc, e.time_zone,
                e.all_day_start_on, e.all_day_end_on
           FROM calendar_source_items i JOIN calendar_events e ON e.id = i.linked_event_id
          WHERE i.source_id IN (${calendarSourceIds.map(() => "?").join(", ")}) AND e.deleted_at IS NULL
          ORDER BY e.id`,
      )
      .all(...calendarSourceIds) as EventRaw[];
    return rows.map(toActiveEvent);
  }

  /** 시작 시각이 같은, 지워지지 않은 일정과 그 제목 */
  activeEventsStartingAt(startUtc: number): (ActiveEvent & { title: string })[] {
    const rows = this.db.conn
      .prepare(
        `SELECT id, public_id, kind, revision, start_utc, end_utc, time_zone, all_day_start_on, all_day_end_on, payload_ciphertext
           FROM calendar_events WHERE start_utc = ? AND deleted_at IS NULL ORDER BY id`,
      )
      .all(startUtc) as (EventRaw & { payload_ciphertext: Buffer })[];
    return rows.map((r) => ({
      ...toActiveEvent(r),
      title: this.crypto.openJson<EventEnvelope>(r.payload_ciphertext, eventAad(r.public_id, r.revision)).title,
    }));
  }
}

interface EventRaw {
  id: number;
  public_id: string;
  kind: string;
  revision: number;
  start_utc: number;
  end_utc: number;
  time_zone: string;
  all_day_start_on: string | null;
  all_day_end_on: string | null;
}

const toActiveEvent = (r: EventRaw): ActiveEvent => ({
  id: r.id,
  publicId: r.public_id,
  kind: r.kind,
  revision: r.revision,
  startUtc: r.start_utc,
  endUtc: r.end_utc,
  timeZone: r.time_zone,
  allDayStartOn: r.all_day_start_on,
  allDayEndOn: r.all_day_end_on,
});
