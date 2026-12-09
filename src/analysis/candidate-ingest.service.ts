import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ApprovalInvalidator } from "../approval/approval-invalidator.js";
import type { CandidateEnvelope } from "../calendar/envelopes.js";
import { toApiId } from "../common/ids.js";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { canonicalJson } from "./canonical-json.js";
import { CandidateRepository } from "./candidate.repository.js";

/** 수집 결과 한 건. 분석(C-04)과 ICS·Google 수집(G-01·G-02)이 같은 형식으로 넘긴다. */
export interface IngestItem {
  /** 출처 안에서 같은 일정을 가리키는 값. HMAC으로 바꿔 저장한다. */
  itemKey: string;
  kind: string;
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  envelope: CandidateEnvelope;
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  targetEventId: number | null;
  baseEventRevision: number | null;
  confirmationReasons: string[];
}

export interface IngestContext {
  /** calendar_sources.id */
  calendarSourceId: number;
  analysisRowId: number | null;
  importRowId: number | null;
  now: number;
}

export interface IngestResult {
  /** 새로 만들었거나 같은 내용으로 이미 있던 후보의 public_id (items 순서) */
  candidateIds: string[];
  created: number;
  /** 새 버전이 생겨 제외된 이전 후보 */
  dismissed: string[];
}

/** 일정 수집(G-01 ICS, G-02 Google)의 한 건. 버전은 시간·장소로만 가른다. */
export interface ImportedItem {
  /** UID|RECURRENCE-ID 등. HMAC으로 바꿔 저장한다. */
  itemKey: string;
  cancelled: boolean;
  /** 앞뒤 비교 값(자릿수를 맞춘 문자열). 작으면 더 오래된 자료다. */
  order: string;
  kind: string;
  envelope: CandidateEnvelope;
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  /** 시각을 정하지 못했으면 원문 시각(버전 비교에 쓴다) */
  unclearTime: string | null;
  confirmationReasons: string[];
}

export interface ImportIngestResult {
  candidateIds: string[];
  created: number;
  updated: number;
  cancelled: number;
  skipped: number;
}

/** 버전 키 끝에 붙는 재등장 표시(#r1, #r2, …) */
const REAPPEAR = "#r";

@Injectable()
export class CandidateIngestService {
  constructor(
    @Inject(CandidateRepository) private readonly repo: CandidateRepository,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
    @Inject(ApprovalInvalidator) private readonly invalidator: ApprovalInvalidator,
    @Inject(Db) private readonly db: Db,
  ) {}

  /**
   * 일정 후보를 저장한다. 반드시 Db.tx 안에서 부른다.
   * - 같은 항목의 최신 버전과 내용이 같으면 새로 만들지 않는다(같은 메일을 다시 분석해도 후보가 늘지 않는다).
   * - 내용이 다르면 새 버전 후보를 만들고, 그 항목의 검토 전 후보는 제외하고 승인을 무효로 한다.
   * - 예전 버전과 내용이 같아지면 버전 키 끝에 #r1, #r2를 붙인다(01 설계 7장).
   * - 반영한 일정이 지워져 연결이 끊긴 항목은 내용이 같아도 새 후보(#rN)로 다시 제안한다(H-04).
   */
  ingest(items: IngestItem[], ctx: IngestContext): IngestResult {
    if (!this.db.conn.inTransaction) throw new Error("CandidateIngestService.ingest must run inside Db.tx");
    const result: IngestResult = { candidateIds: [], created: 0, dismissed: [] };
    for (const item of items) {
      const itemKey = this.crypto.hmac(item.itemKey, "candidate-item").toString("hex");
      const versionKey = this.crypto.hmac(canonicalJson(versionOf(item)), "candidate-version").toString("hex");
      const row = this.repo.upsertItem(ctx.calendarSourceId, itemKey);

      if (
        row.latestVersionKey !== null &&
        row.latestVersionKey.split(REAPPEAR)[0] === versionKey &&
        !this.repo.reappearsAfterDelete(row.id, row.latestVersionKey)
      ) {
        result.candidateIds.push(this.repo.candidateByVersion(row.id, row.latestVersionKey)!);
        continue;
      }
      let key = versionKey;
      for (let n = 1; this.repo.candidateByVersion(row.id, key) !== null; n++) key = `${versionKey}${REAPPEAR}${n}`;

      for (const old of this.repo.dismissPending(row.id, ctx.now)) {
        this.invalidator.invalidate("CANDIDATE", toApiId("CND", old), "CANDIDATE_SUPERSEDED");
        result.dismissed.push(old);
      }
      const publicId = randomUUID();
      this.repo.insert({
        publicId,
        sourceItemId: row.id,
        versionKey: key,
        envelope: item.envelope,
        kind: item.kind,
        changeType: item.changeType,
        startUtc: item.startUtc,
        endUtc: item.endUtc,
        timeZone: item.timeZone,
        allDayStartOn: item.allDayStartOn,
        allDayEndOn: item.allDayEndOn,
        targetEventId: item.targetEventId,
        baseEventRevision: item.baseEventRevision,
        confirmationReasons: item.confirmationReasons,
        analysisRowId: ctx.analysisRowId,
        importRowId: ctx.importRowId,
        now: ctx.now,
      });
      this.repo.setLatestVersion(row.id, key);
      result.candidateIds.push(publicId);
      result.created++;
    }
    return result;
  }

  /**
   * 일정 수집(G-01·G-02) 저장. 반드시 Db.tx 안에서 부른다. 항목마다 ①부터 판단하고 해당하면 거기서 끝낸다.
   * ① 더 오래된 자료면 건너뛴다(latest_version_key·order를 옮기지 않는다). 아니면 order는 항상 새 값으로 올린다.
   * ② 취소: 연결된 활성 일정이 있으면 CANCEL 후보(이미 취소면 건너뜀), 없으면 pending 후보를 제외하고 최신 버전을 취소로 옮긴다.
   * ③ 최신 버전과 같으면 건너뛴다(기존 후보 그대로). ④ 단, 반영한 일정이 지워졌으면 #rN으로 다시 제안한다.
   * ⑤ 그 밖에는 연결된 활성 일정이 있으면 UPDATE(차이가 없으면 건너뜀), 없으면 CREATE.
   * 후보를 만들거나 최신 버전을 옮길 때마다 이 항목의 이전 pending 후보를 제외하고 그 승인을 무효로 한다.
   */
  ingestImported(items: ImportedItem[], ctx: IngestContext): ImportIngestResult {
    if (!this.db.conn.inTransaction) throw new Error("CandidateIngestService.ingestImported must run inside Db.tx");
    const result: ImportIngestResult = { candidateIds: [], created: 0, updated: 0, cancelled: 0, skipped: 0 };
    const cancelKey = this.crypto.hmac("CANCELLED", "candidate-version").toString("hex");
    for (const item of items) {
      const itemKey = this.crypto.hmac(item.itemKey, "candidate-item").toString("hex");
      const row = this.repo.upsertItem(ctx.calendarSourceId, itemKey);
      const latestOrder = this.repo.latestOrder(row.id);
      // ① 더 오래된 자료
      if (latestOrder !== null && item.order < latestOrder) {
        result.skipped++;
        continue;
      }
      this.repo.setLatestOrder(row.id, item.order);
      const latestBase = row.latestVersionKey?.split(REAPPEAR)[0] ?? null;
      const linked = this.repo.linkedActiveEvent(row.id);

      // ② 취소
      if (item.cancelled) {
        if (!linked) {
          this.dismissPending(row.id, ctx.now);
          this.repo.setLatestVersion(row.id, cancelKey);
          continue;
        }
        if (latestBase === cancelKey) {
          result.skipped++;
          continue;
        }
        result.candidateIds.push(
          this.insertImported(row.id, cancelKey, item, ctx, {
            changeType: "CANCEL",
            kind: linked.kind,
            startUtc: linked.startUtc,
            endUtc: linked.endUtc,
            timeZone: linked.timeZone,
            allDayStartOn: linked.allDayStartOn,
            allDayEndOn: linked.allDayEndOn,
            targetEventId: linked.id,
            baseEventRevision: linked.revision,
            confirmationReasons: [],
          }),
        );
        result.cancelled++;
        continue;
      }

      const versionKey = this.crypto.hmac(canonicalJson(importVersionOf(item)), "candidate-version").toString("hex");
      // ③ 같은 버전. ④ 반영한 일정이 지워졌으면 다시 제안한다.
      if (latestBase === versionKey) {
        if (!linked && this.repo.reappearsAfterDelete(row.id, row.latestVersionKey!)) {
          result.candidateIds.push(this.insertImported(row.id, versionKey, item, ctx, this.createValues(item)));
          result.created++;
        } else {
          result.skipped++;
        }
        continue;
      }

      // ⑤ 새 버전
      if (linked) {
        if (sameAsEvent(item, linked)) {
          // 취소가 철회된 경우 등: 일정과 차이가 없으면 후보 없이 최신 버전만 옮긴다.
          this.dismissPending(row.id, ctx.now);
          this.repo.setLatestVersion(row.id, versionKey);
          result.skipped++;
          continue;
        }
        result.candidateIds.push(
          this.insertImported(row.id, versionKey, item, ctx, {
            ...this.createValues(item),
            changeType: "UPDATE",
            targetEventId: linked.id,
            baseEventRevision: linked.revision,
          }),
        );
        result.updated++;
        continue;
      }
      result.candidateIds.push(this.insertImported(row.id, versionKey, item, ctx, this.createValues(item)));
      result.created++;
    }
    return result;
  }

  private createValues(item: ImportedItem): ImportedValues {
    return {
      changeType: "CREATE",
      kind: item.kind,
      startUtc: item.startUtc,
      endUtc: item.endUtc,
      timeZone: item.timeZone,
      allDayStartOn: item.allDayStartOn,
      allDayEndOn: item.allDayEndOn,
      targetEventId: null,
      baseEventRevision: null,
      confirmationReasons: item.confirmationReasons,
    };
  }

  /** 이전 pending 후보를 제외하고 새 후보를 넣는다. 이미 쓰인 버전 키면 #rN을 붙인다. 후보 public_id를 돌려준다. */
  private insertImported(
    itemId: number,
    versionKey: string,
    item: ImportedItem,
    ctx: IngestContext,
    v: ImportedValues,
  ): string {
    let key = versionKey;
    for (let n = 1; this.repo.candidateByVersion(itemId, key) !== null; n++) key = `${versionKey}${REAPPEAR}${n}`;
    this.dismissPending(itemId, ctx.now);
    const publicId = randomUUID();
    this.repo.insert({
      publicId,
      sourceItemId: itemId,
      versionKey: key,
      envelope: item.envelope,
      ...v,
      analysisRowId: ctx.analysisRowId,
      importRowId: ctx.importRowId,
      now: ctx.now,
    });
    this.repo.setLatestVersion(itemId, key);
    return toApiId("CND", publicId);
  }

  private dismissPending(itemId: number, now: number): void {
    for (const old of this.repo.dismissPending(itemId, now)) {
      this.invalidator.invalidate("CANDIDATE", toApiId("CND", old), "CANDIDATE_SUPERSEDED");
    }
  }
}

interface ImportedValues {
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  kind: string;
  startUtc: number | null;
  endUtc: number | null;
  timeZone: string | null;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
  targetEventId: number | null;
  baseEventRevision: number | null;
  confirmationReasons: string[];
}

/** 연결된 일정의 현재 시간·장소와 차이가 없는지 */
function sameAsEvent(
  item: ImportedItem,
  e: {
    startUtc: number;
    endUtc: number;
    allDayStartOn: string | null;
    allDayEndOn: string | null;
    location: string | null;
  },
): boolean {
  return (
    item.startUtc === e.startUtc &&
    item.endUtc === e.endUtc &&
    item.allDayStartOn === e.allDayStartOn &&
    item.allDayEndOn === e.allDayEndOn &&
    normalizeLocation(item.envelope.location) === normalizeLocation(e.location)
  );
}

/** 수집 버전: 시작·종료·시간대·종일 여부·장소를 정규화한 값 */
function importVersionOf(item: ImportedItem): unknown {
  return {
    startUtc: item.startUtc,
    endUtc: item.endUtc,
    timeZone: item.timeZone,
    allDayStartOn: item.allDayStartOn,
    allDayEndOn: item.allDayEndOn,
    unclearTime: item.unclearTime,
    location: normalizeLocation(item.envelope.location),
  };
}

const normalizeLocation = (s: string | null): string | null => {
  const t = s?.normalize("NFC").replace(/\s+/g, " ").trim() ?? "";
  return t === "" ? null : t;
};

/** 버전을 가르는 내용. 근거 위치·설명까지 같으면 같은 버전이다. */
function versionOf(item: IngestItem): unknown {
  const e = item.envelope;
  return {
    kind: item.kind,
    changeType: item.changeType,
    title: e.title,
    location: e.location,
    description: e.description,
    evidence: e.evidence,
    externalUid: e.externalUid,
    startUtc: item.startUtc,
    endUtc: item.endUtc,
    timeZone: item.timeZone,
    allDayStartOn: item.allDayStartOn,
    allDayEndOn: item.allDayEndOn,
    targetEventId: item.targetEventId,
    baseEventRevision: item.baseEventRevision,
    confirmationReasons: item.confirmationReasons,
  };
}
