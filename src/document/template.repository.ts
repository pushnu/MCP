import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";

export interface TemplateRow {
  id: number;
  code: string;
  version: number;
  title: string;
}

export interface TemplateFieldRow {
  templateId: number;
  targetKey: string;
  fieldCode: string;
  fieldLabel: string;
  category: string;
  isRequired: number;
}

/** 요구사항 한 줄 (입력 칸이면 field*, 첨부면 docType*) */
export interface RequirementRow {
  id: number;
  targetKey: string;
  fieldCode: string | null;
  fieldLabel: string | null;
  category: string | null;
  docType: string | null;
  docTypeLabel: string | null;
  isRequired: number;
  maxIssueAgeDays: number | null;
}

/** 양식과 요구사항은 앱에 포함된 자료라 암호화하지 않는다. */
@Injectable()
export class TemplateRepository {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** 모든 양식(이전 버전 포함). 시작 검사용 */
  all(): TemplateRow[] {
    return this.db.conn
      .prepare("SELECT id, code, version, title FROM form_templates ORDER BY id")
      .all() as TemplateRow[];
  }

  /** 코드마다 가장 높은 버전만 */
  latest(): TemplateRow[] {
    return this.db.conn
      .prepare(
        `SELECT t.id, t.code, t.version, t.title FROM form_templates t
          WHERE t.version = (SELECT MAX(version) FROM form_templates WHERE code = t.code)
          ORDER BY t.id`,
      )
      .all() as TemplateRow[];
  }

  /** 양식 하나의 모든 요구사항 target_key (입력 칸과 첨부 모두) */
  targetKeys(templateId: number): string[] {
    return (
      this.db.conn.prepare("SELECT target_key FROM form_requirements WHERE template_id = ?").all(templateId) as {
        target_key: string;
      }[]
    ).map((r) => r.target_key);
  }

  /** 입력 칸 요구사항(field_code가 있는 것)만, 요구사항 순서대로 */
  fields(templateIds: number[]): TemplateFieldRow[] {
    if (templateIds.length === 0) return [];
    return this.db.conn
      .prepare(
        `SELECT r.template_id AS templateId, r.target_key AS targetKey, r.field_code AS fieldCode,
                f.label AS fieldLabel, f.category, r.is_required AS isRequired
           FROM form_requirements r JOIN field_types f ON f.code = r.field_code
          WHERE r.field_code IS NOT NULL AND r.template_id IN (SELECT value FROM json_each(?))
          ORDER BY r.template_id, r.id`,
      )
      .all(JSON.stringify(templateIds)) as TemplateFieldRow[];
  }

  /** 양식 하나 (이전 버전 포함). 없으면 null */
  find(id: number): TemplateRow | null {
    return (
      (this.db.conn.prepare("SELECT id, code, version, title FROM form_templates WHERE id = ?").get(id) as
        TemplateRow | undefined) ?? null
    );
  }

  /** 양식 하나의 모든 요구사항 (요구사항 행 순서) */
  requirements(templateId: number): RequirementRow[] {
    return this.db.conn
      .prepare(
        `SELECT r.id, r.target_key AS targetKey, r.field_code AS fieldCode, f.label AS fieldLabel, f.category,
                r.document_type_code AS docType, d.label AS docTypeLabel, r.is_required AS isRequired,
                r.max_issue_age_days AS maxIssueAgeDays
           FROM form_requirements r
           LEFT JOIN field_types f ON f.code = r.field_code
           LEFT JOIN document_types d ON d.code = r.document_type_code
          WHERE r.template_id = ? ORDER BY r.id`,
      )
      .all(templateId) as RequirementRow[];
  }

  /** 이 분류들에 속한 개인정보 항목 코드 (field_types만 읽고 값은 읽지 않는다). */
  fieldCodesIn(categories: string[]): string[] {
    return (
      this.db.conn
        .prepare("SELECT code FROM field_types WHERE category IN (SELECT value FROM json_each(?)) ORDER BY code")
        .all(JSON.stringify(categories)) as { code: string }[]
    ).map((r) => r.code);
  }
}
