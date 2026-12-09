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
}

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
