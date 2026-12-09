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
}
