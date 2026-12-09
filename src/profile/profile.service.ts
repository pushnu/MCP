import { Inject, Injectable } from "@nestjs/common";
import { toApiId } from "../common/ids.js";
import { CounterService } from "../core/counter.service.js";
import { PROFILE_KEYS, type FindFieldsQuery, type ProfileKey } from "./dto/find-fields.query.js";
import { maskValue } from "./mask.js";
import { CUSTOM_PREFIX, ProfileRepository, type FieldRow } from "./profile.repository.js";
import type { FieldItem, FieldListResponse } from "./responses.js";

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

const keyOf = (code: string): ProfileKey =>
  code.startsWith(CUSTOM_PREFIX) ? "CUSTOM" : (PROFILE_KEYS.find((k) => k === code) ?? "CUSTOM");

/** 정해진 키 순서(PROFILE_KEYS), 같은 키(CUSTOM) 안에서는 등록 순서 대신 코드 순서 */
const byKeyOrder = (a: FieldRow, b: FieldRow): number =>
  PROFILE_KEYS.indexOf(keyOf(a.code)) - PROFILE_KEYS.indexOf(keyOf(b.code)) ||
  (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

@Injectable()
export class ProfileService {
  constructor(
    @Inject(ProfileRepository) private readonly repo: ProfileRepository,
    @Inject(CounterService) private readonly counters: CounterService,
  ) {}

  /** B-01 개인정보 항목 조회 */
  find(q: FindFieldsQuery): FieldListResponse {
    const rows = this.repo.findAll({ category: q.category, keys: q.keys }).sort(byKeyOrder);
    return {
      items: rows.map((r) => this.toItem(r, q.reveal)),
      profileRevision: this.counters.get("profile"),
    };
  }

  private toItem(r: FieldRow, reveal: boolean): FieldItem {
    const key = keyOf(r.code);
    return {
      fieldId: r.code,
      key,
      label: key === "CUSTOM" ? (r.envelope.label ?? r.typeLabel) : r.typeLabel,
      category: r.category as FieldItem["category"],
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
