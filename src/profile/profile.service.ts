import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ApprovalInvalidator } from "../approval/approval-invalidator.js";
import { ApiError } from "../common/api-error.js";
import { toApiId } from "../common/ids.js";
import { AfterCommit } from "../core/after-commit.js";
import { Clock } from "../core/clock.js";
import { CounterService } from "../core/counter.service.js";
import { Db } from "../core/db.js";
import { PROFILE_KEYS, type FindFieldsQuery, type ProfileKey } from "./dto/find-fields.query.js";
import type { SaveFieldItem } from "./dto/save-fields.dto.js";
import { maskValue } from "./mask.js";
import { validateFieldValue } from "./profile-validators.js";
import { CUSTOM_PREFIX, ProfileRepository, type FieldEnvelope, type FieldRow } from "./profile.repository.js";
import type { DeleteFieldResponse, FieldItem, FieldListResponse, SaveFieldsResponse } from "./responses.js";

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

const keyOf = (code: string): ProfileKey =>
  code.startsWith(CUSTOM_PREFIX) ? "CUSTOM" : (PROFILE_KEYS.find((k) => k === code) ?? "CUSTOM");

/** 정해진 키 순서(PROFILE_KEYS), 같은 키(CUSTOM) 안에서는 코드 순서 */
const byKeyOrder = (a: FieldRow, b: FieldRow): number =>
  PROFILE_KEYS.indexOf(keyOf(a.code)) - PROFILE_KEYS.indexOf(keyOf(b.code)) ||
  (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

const DOC_ID = /^DOC_([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

/** 오류에는 항목 위치와 칸 이름만 담는다. 값은 넣지 않는다. */
const invalid = (field: string): ApiError =>
  new ApiError(400, "VALIDATION_ERROR", "요청 값을 확인해 주세요.", { fields: [field] });
const stale = (): ApiError =>
  new ApiError(409, "STALE_REVISION", "다른 곳에서 먼저 수정된 항목이 있습니다. 다시 조회해 주세요.");
const duplicate = (): ApiError => new ApiError(409, "DUPLICATE_FIELD_KEY", "같은 항목이 이미 있습니다.");

type SaveResult = SaveFieldsResponse["items"][number];

@Injectable()
export class ProfileService {
  constructor(
    @Inject(ProfileRepository) private readonly repo: ProfileRepository,
    @Inject(CounterService) private readonly counters: CounterService,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ApprovalInvalidator) private readonly invalidator: ApprovalInvalidator,
    @Inject(AfterCommit) private readonly afterCommit: AfterCommit,
  ) {}

  /** B-01 개인정보 항목 조회 */
  find(q: FindFieldsQuery): FieldListResponse {
    const rows = this.repo.findAll({ category: q.category, keys: q.keys }).sort(byKeyOrder);
    return {
      items: rows.map((r) => this.toItem(r, q.reveal)),
      profileRevision: this.counters.get("profile"),
    };
  }

  /**
   * E-01 승인 요약: 항목 코드(fieldId)마다 화면 이름과 현재 revision. 값은 열지만 돌려주지 않는다.
   * 저장되지 않은 항목이 있으면 404
   */
  approvalFields(codes: string[]): { fieldId: string; label: string; revision: number }[] {
    return codes.map((code) => {
      const r = this.repo.findOne(code);
      if (!r) throw new ApiError(404, "NOT_FOUND", "개인정보 항목을 찾을 수 없습니다.");
      const key = keyOf(r.code);
      return {
        fieldId: r.code,
        label: key === "CUSTOM" ? (r.envelope.label ?? r.typeLabel) : r.typeLabel,
        revision: r.revision,
      };
    });
  }

  /**
   * D-03 실행 직전 확인: 승인에 고정한 항목 revision이 지금과 모두 같은지. 값을 열지 않는다.
   */
  revisionsMatch(fields: { fieldId: string; revision: number }[]): boolean {
    return fields.every((f) => this.repo.revisionOf(f.fieldId) === f.revision);
  }

  /**
   * D-03 초안 값: 승인에 고정한 항목만 복호화한다. 없거나 revision이 다르면 null(부르는 쪽이 409로 막는다).
   * 값은 PC 안에서 칸에 넣는 데만 쓴다. 로그·감사·응답에는 maskedValue만 쓴다.
   */
  draftValue(fieldId: string, revision: number): { value: string; maskedValue: string } | null {
    if (this.repo.revisionOf(fieldId) !== revision) return null;
    const row = this.repo.findOne(fieldId);
    if (!row || row.revision !== revision) return null;
    return { value: row.envelope.value, maskedValue: maskValue(keyOf(row.code), row.envelope.value) };
  }

  /** D-04: 초안에 저장한 값을 그 항목의 키에 맞춰 가린다. */
  mask(fieldId: string, value: string): string {
    return maskValue(keyOf(fieldId), value);
  }

  /** B-06: 이 문서(documents.public_id)를 근거로 한 항목 ID(fieldId)를 정해진 키 순서로 */
  fieldIdsBySourceDocument(documentUuid: string): string[] {
    return this.repo
      .codesBySourceDocument(documentUuid)
      .sort((a, b) => PROFILE_KEYS.indexOf(keyOf(a)) - PROFILE_KEYS.indexOf(keyOf(b)) || (a < b ? -1 : a > b ? 1 : 0));
  }

  /**
   * C-03 가림 사전: 저장된 항목의 키와 평문 값.
   * 외부 전송 전 본문에서 같은 문자열을 찾는 데만 쓴다. 로그·응답에 넣지 않는다.
   */
  knownValues(): { key: ProfileKey; value: string }[] {
    return this.repo.findAll({}).map((r) => ({ key: keyOf(r.code), value: r.envelope.value }));
  }

  /**
   * D-02 준비 상태 확인: 항목 하나가 준비됐는지. 범위 확인은 부르는 쪽이 먼저 한다.
   * 행이 없으면 MISSING, valid_until < 오늘이면 EXPIRED, 복호화까지 성공하면 READY(마스킹 값).
   * 복호화 실패는 MISSING으로 센다.
   */
  preparationStatus(
    code: string,
    today: string,
  ): { status: "READY" | "MISSING" | "EXPIRED"; fieldId: string | null; maskedValue: string | null } {
    const row = this.repo.findForCheck(code);
    if (!row) return { status: "MISSING", fieldId: null, maskedValue: null };
    if (row.validUntil !== null && row.validUntil < today)
      return { status: "EXPIRED", fieldId: code, maskedValue: null };
    if (!row.envelope) return { status: "MISSING", fieldId: null, maskedValue: null };
    return { status: "READY", fieldId: code, maskedValue: maskValue(keyOf(code), row.envelope.value) };
  }

  /** B-02 개인정보 항목 일괄 저장. 한 건이라도 실패하면 아무것도 저장하지 않는다. */
  save(items: SaveFieldItem[]): SaveFieldsResponse {
    this.checkBeforeTx(items);

    const invalidated = new Set<string>();
    let changed = false;
    const result = this.db.tx(() => {
      const now = this.clock.now();
      const saved = items.map((item, i) => {
        const r = item.fieldId ? this.updateOne(item, i, now, invalidated) : this.createOne(item, i, now);
        if (r.result !== "UNCHANGED") changed = true;
        return r;
      });
      const profileRevision = changed ? this.counters.bump("profile") : this.counters.get("profile");
      return { items: saved, profileRevision, invalidatedApprovals: [...invalidated] };
    });

    // 누락 알림 재계산은 커밋 뒤에 한다(DocumentModule이 등록한다).
    if (changed) this.afterCommit.run("recheckOpen");
    return result;
  }

  /** B-03 개인정보 항목 삭제. 초안(form_drafts)은 만든 시점의 값을 유지하므로 건드리지 않는다. */
  remove(fieldId: string, revision: number): DeleteFieldResponse {
    const result = this.db.tx(() => {
      const current = this.repo.revisionOf(fieldId);
      if (current === null) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
      if (current !== revision)
        throw new ApiError(409, "STALE_REVISION", "항목이 이미 변경되었습니다. 다시 조회해 주세요.");
      // 승인을 먼저 무효화해야 같은 키를 다시 등록해도 옛 승인이 새 값에 쓰이지 않는다.
      const invalidatedApprovals = this.invalidator.invalidate("PROFILE_FIELD", fieldId);
      this.repo.remove(fieldId);
      const profileRevision = this.counters.bump("profile");
      return { fieldId, deleted: true, profileRevision, invalidatedApprovals };
    });
    this.afterCommit.run("recheckOpen");
    return result;
  }

  /** 트랜잭션 전 검사: 값 형식, 정해진 키의 분류, fieldId·key 짝, 요청 안 중복 */
  private checkBeforeTx(items: SaveFieldItem[]): void {
    const categories = this.repo.fixedCategories();
    const keys = new Set<string>();
    const fieldIds = new Set<string>();
    items.forEach((item, i) => {
      if (!validateFieldValue(item.key, item.value)) throw invalid(`items[${i}].value`);
      if (item.key !== "CUSTOM" && categories.get(item.key) !== item.category) throw invalid(`items[${i}].category`);
      if (item.fieldId) {
        const matches =
          item.key === "CUSTOM"
            ? item.fieldId.startsWith(CUSTOM_PREFIX) && item.fieldId.length > CUSTOM_PREFIX.length
            : item.fieldId === item.key;
        if (!matches) throw invalid(`items[${i}].fieldId`);
        if (fieldIds.has(item.fieldId)) throw duplicate();
        fieldIds.add(item.fieldId);
      }
      if (item.sourceDocumentId && !DOC_ID.test(item.sourceDocumentId)) throw invalid(`items[${i}].sourceDocumentId`);
      if (item.key !== "CUSTOM") {
        if (keys.has(item.key)) throw duplicate();
        keys.add(item.key);
      }
    });
  }

  private createOne(item: SaveFieldItem, i: number, now: number): SaveResult {
    let code: string = item.key;
    if (item.key === "CUSTOM") {
      code = `${CUSTOM_PREFIX}${randomUUID()}`;
      this.repo.insertCustomType(code, item.category);
    } else if (this.repo.exists(code)) {
      throw duplicate();
    }
    this.repo.insert({
      code,
      envelope: this.envelopeOf(item),
      revision: 1,
      validUntil: item.validUntil ?? null,
      sourceDocumentRowId: this.documentRowId(item, i),
      now,
    });
    return { fieldId: code, key: item.key, revision: 1, result: "CREATED" };
  }

  private updateOne(item: SaveFieldItem, i: number, now: number, invalidated: Set<string>): SaveResult {
    const code = item.fieldId!;
    const current = this.repo.findOne(code);
    // 다른 곳에서 지웠거나 먼저 고쳤다.
    if (!current || current.revision !== item.revision) throw stale();

    const envelope = this.envelopeOf(item);
    const validUntil = item.validUntil ?? null;
    const sourceUuid = item.sourceDocumentId ? item.sourceDocumentId.slice(4) : null;
    const sourceDocumentRowId = this.documentRowId(item, i);
    const same =
      current.envelope.value === envelope.value &&
      (current.envelope.label ?? null) === (envelope.label ?? null) &&
      current.validUntil === validUntil &&
      current.sourceDocumentUuid === sourceUuid &&
      current.category === item.category;
    if (same) {
      this.repo.confirm(code, now);
      return { fieldId: code, key: item.key, revision: current.revision, result: "UNCHANGED" };
    }

    const revision = current.revision + 1;
    if (item.key === "CUSTOM" && current.category !== item.category)
      this.repo.updateCustomCategory(code, item.category);
    this.repo.update({ code, envelope, revision, validUntil, sourceDocumentRowId, now });
    for (const id of this.invalidator.invalidate("PROFILE_FIELD", code)) invalidated.add(id);
    return { fieldId: code, key: item.key, revision, result: "UPDATED" };
  }

  /** CUSTOM만 사용자가 쓴 이름을 봉투에 담는다. 정해진 키의 label은 field_types 값을 쓴다. */
  private envelopeOf(item: SaveFieldItem): FieldEnvelope {
    return item.key === "CUSTOM" ? { value: item.value, label: item.label! } : { value: item.value };
  }

  private documentRowId(item: SaveFieldItem, i: number): number | null {
    if (!item.sourceDocumentId) return null;
    const id = this.repo.documentRowId(item.sourceDocumentId.slice(4));
    if (id === null) throw invalid(`items[${i}].sourceDocumentId`);
    return id;
  }

  private toItem(r: FieldRow, reveal: boolean): FieldItem {
    const key = keyOf(r.code);
    return {
      fieldId: r.code,
      key,
      label: key === "CUSTOM" ? (r.envelope.label ?? r.typeLabel) : r.typeLabel,
      category: r.category,
      value: reveal ? r.envelope.value : maskValue(key, r.envelope.value),
      masked: !reveal,
      sourceDocumentId: r.sourceDocumentUuid === null ? null : toApiId("DOC", r.sourceDocumentUuid),
      validUntil: r.validUntil,
      revision: r.revision,
      // 명세는 null을 허용하지 않는다. 확인한 적이 없으면 마지막 수정 시각을 쓴다.
      confirmedAt: toIsoSeconds(r.confirmedAt ?? r.updatedAt),
      updatedAt: toIsoSeconds(r.updatedAt),
    };
  }
}
