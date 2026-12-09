import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import type { ProfileCategory } from "./dto/find-fields.query.js";

export const CUSTOM_PREFIX = "CUSTOM:";

/** value_ciphertext 안의 봉투. label은 CUSTOM 항목에만 있다. */
export interface FieldEnvelope {
  value: string;
  label?: string;
}

/** 복호화한 personal_fields 한 행 */
export interface FieldRow {
  /** field_code. API의 fieldId와 같다. */
  code: string;
  /** field_types.label (CUSTOM은 '직접 입력') */
  typeLabel: string;
  category: ProfileCategory;
  envelope: FieldEnvelope;
  revision: number;
  validUntil: string | null;
  /** documents.public_id (UUID) */
  sourceDocumentUuid: string | null;
  confirmedAt: number | null;
  updatedAt: number;
}

interface RawRow {
  field_code: string;
  label: string;
  category: ProfileCategory;
  value_ciphertext: Buffer;
  revision: number;
  valid_until: string | null;
  source_public_id: string | null;
  confirmed_at: number | null;
  updated_at: number;
}

/** AAD = "personal_fields|field_code|revision|value" */
export const fieldAad = (code: string, revision: number): string => `personal_fields|${code}|${revision}|value`;

@Injectable()
export class ProfileRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /**
   * 개인정보 항목을 읽어 봉투를 연다. FORM 분류 코드는 개인정보가 아니므로 빼고 읽는다.
   * keys의 CUSTOM은 'CUSTOM:' 으로 시작하는 모든 코드를 뜻한다.
   */
  findAll(filter: { category?: ProfileCategory; keys?: string[] }): FieldRow[] {
    const where = ["t.category <> 'FORM'"];
    const params: unknown[] = [];
    if (filter.category) {
      where.push("t.category = ?");
      params.push(filter.category);
    }
    if (filter.keys) {
      const fixed = filter.keys.filter((k) => k !== "CUSTOM");
      const parts: string[] = [];
      if (fixed.length) {
        parts.push(`f.field_code IN (${fixed.map(() => "?").join(", ")})`);
        params.push(...fixed);
      }
      if (filter.keys.includes("CUSTOM")) {
        parts.push("substr(f.field_code, 1, ?) = ?");
        params.push(CUSTOM_PREFIX.length, CUSTOM_PREFIX);
      }
      where.push(parts.length ? `(${parts.join(" OR ")})` : "0");
    }
    const rows = this.db.conn
      .prepare(
        `SELECT f.field_code, t.label, t.category, f.value_ciphertext, f.revision, f.valid_until,
                d.public_id AS source_public_id, f.confirmed_at, f.updated_at
           FROM personal_fields f
           JOIN field_types t ON t.code = f.field_code
           LEFT JOIN documents d ON d.id = f.source_document_id
          WHERE ${where.join(" AND ")}`,
      )
      .all(...params) as RawRow[];
    return rows.map((r) => this.toRow(r));
  }

  private toRow(r: RawRow): FieldRow {
    const envelope = this.crypto.openJson<FieldEnvelope>(r.value_ciphertext, fieldAad(r.field_code, r.revision));
    return {
      code: r.field_code,
      typeLabel: r.label,
      category: r.category,
      envelope,
      revision: r.revision,
      validUntil: r.valid_until,
      sourceDocumentUuid: r.source_public_id,
      confirmedAt: r.confirmed_at,
      updatedAt: r.updated_at,
    };
  }
}
