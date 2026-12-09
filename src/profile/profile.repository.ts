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

export interface FieldWrite {
  code: string;
  envelope: FieldEnvelope;
  revision: number;
  validUntil: string | null;
  sourceDocumentRowId: number | null;
  /** 초 단위 UTC. confirmed_at과 updated_at에 쓴다. */
  now: number;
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
   * 개인정보 항목을 읽어 봉투를 연다. 근거 문서 ID는 documents에서 읽는다(아래 documentRowId 주석 참고). FORM 분류 코드는 개인정보가 아니므로 빼고 읽는다.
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

  /** 이 문서(documents.public_id)를 근거로 한 항목 코드 */
  codesBySourceDocument(documentUuid: string): string[] {
    const rows = this.db.conn
      .prepare(
        `SELECT f.field_code FROM personal_fields f JOIN documents d ON d.id = f.source_document_id
          WHERE d.public_id = ?`,
      )
      .all(documentUuid) as { field_code: string }[];
    return rows.map((r) => r.field_code);
  }

  /** 항목 하나. 없거나 FORM 분류면 null */
  findOne(code: string): FieldRow | null {
    const row = this.db.conn
      .prepare(
        `SELECT f.field_code, t.label, t.category, f.value_ciphertext, f.revision, f.valid_until,
                d.public_id AS source_public_id, f.confirmed_at, f.updated_at
           FROM personal_fields f
           JOIN field_types t ON t.code = f.field_code
           LEFT JOIN documents d ON d.id = f.source_document_id
          WHERE f.field_code = ? AND t.category <> 'FORM'`,
      )
      .get(code) as RawRow | undefined;
    return row ? this.toRow(row) : null;
  }

  /**
   * D-02 준비 상태 확인용 항목 하나. 없거나 FORM 분류면 null.
   * 복호화에 실패하면 envelope가 null이다(예외를 던지지 않는다).
   */
  findForCheck(code: string): { validUntil: string | null; envelope: FieldEnvelope | null } | null {
    const row = this.db.conn
      .prepare(
        `SELECT f.value_ciphertext, f.revision, f.valid_until FROM personal_fields f
           JOIN field_types t ON t.code = f.field_code
          WHERE f.field_code = ? AND t.category <> 'FORM'`,
      )
      .get(code) as { value_ciphertext: Buffer; revision: number; valid_until: string | null } | undefined;
    if (!row) return null;
    let envelope: FieldEnvelope | null;
    try {
      envelope = this.crypto.openJson<FieldEnvelope>(row.value_ciphertext, fieldAad(code, row.revision));
    } catch {
      envelope = null;
    }
    return { validUntil: row.valid_until, envelope };
  }

  /** 개인정보 항목의 revision. 없거나 FORM 분류면 null. 값을 열지 않는다. */
  revisionOf(code: string): number | null {
    const row = this.db.conn
      .prepare(
        `SELECT f.revision FROM personal_fields f JOIN field_types t ON t.code = f.field_code
          WHERE f.field_code = ? AND t.category <> 'FORM'`,
      )
      .get(code) as { revision: number } | undefined;
    return row?.revision ?? null;
  }

  /** 항목을 지운다. CUSTOM이면 그 항목만 쓰던 field_types 행도 지운다. */
  remove(code: string): void {
    this.db.conn.prepare("DELETE FROM personal_fields WHERE field_code = ?").run(code);
    if (code.startsWith(CUSTOM_PREFIX)) this.db.conn.prepare("DELETE FROM field_types WHERE code = ?").run(code);
  }

  exists(code: string): boolean {
    return this.db.conn.prepare("SELECT 1 FROM personal_fields WHERE field_code = ?").get(code) !== undefined;
  }

  /** 정해진 키(CUSTOM 제외)의 분류. field_types에서 읽는다. */
  fixedCategories(): Map<string, string> {
    const rows = this.db.conn
      .prepare("SELECT code, category FROM field_types WHERE substr(code, 1, ?) <> ?")
      .all(CUSTOM_PREFIX.length, CUSTOM_PREFIX) as { code: string; category: string }[];
    return new Map(rows.map((r) => [r.code, r.category]));
  }

  /**
   * 근거 문서의 행 번호. 없으면 null.
   * DocumentVaultModule이 ProfileModule을 import하므로(B-06 linkedProfileFieldIds) 고리를 피하려고 읽기만 SQL로 한다.
   */
  documentRowId(uuid: string): number | null {
    const row = this.db.conn.prepare("SELECT id FROM documents WHERE public_id = ?").get(uuid) as
      { id: number } | undefined;
    return row?.id ?? null;
  }

  /** CUSTOM 항목마다 field_types에 코드를 하나 만든다. 사용자가 쓴 이름은 봉투 안에 둔다. */
  insertCustomType(code: string, category: ProfileCategory): void {
    this.db.conn
      .prepare("INSERT INTO field_types(code, label, category) VALUES (?, '직접 입력', ?)")
      .run(code, category);
  }

  updateCustomCategory(code: string, category: ProfileCategory): void {
    this.db.conn.prepare("UPDATE field_types SET category = ? WHERE code = ?").run(category, code);
  }

  insert(field: FieldWrite): void {
    this.db.conn
      .prepare(
        `INSERT INTO personal_fields(field_code, value_ciphertext, revision, valid_until, source_document_id,
                                     confirmed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...this.writeParams(field), field.now, field.now);
  }

  update(field: FieldWrite): void {
    this.db.conn
      .prepare(
        `UPDATE personal_fields
            SET value_ciphertext = ?, revision = ?, valid_until = ?, source_document_id = ?,
                confirmed_at = ?, updated_at = ?
          WHERE field_code = ?`,
      )
      .run(...this.writeParams(field).slice(1), field.now, field.now, field.code);
  }

  /** 바뀐 것이 없을 때 사용자가 확인한 시각만 갱신한다. */
  confirm(code: string, now: number): void {
    this.db.conn.prepare("UPDATE personal_fields SET confirmed_at = ? WHERE field_code = ?").run(now, code);
  }

  /** [field_code, 암호문, revision, valid_until, source_document_id] */
  private writeParams(f: FieldWrite): [string, Buffer, number, string | null, number | null] {
    const blob = this.crypto.sealJson(f.envelope, fieldAad(f.code, f.revision));
    return [f.code, blob, f.revision, f.validUntil, f.sourceDocumentRowId];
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
