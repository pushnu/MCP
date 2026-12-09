import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";

export interface PreparationScope {
  profileCategories: string[];
  documentTypes: string[];
}

export interface PreparationCheckRow {
  publicId: string;
  templateRowId: number | null;
  scope: PreparationScope;
}

/** preparation_checks와 form_drafts(DocumentModule의 표). scope에는 분류 이름만 있어 암호화하지 않는다. */
@Injectable()
export class PreparationRepository {
  constructor(@Inject(Db) private readonly db: Db) {}

  insertCheck(c: {
    publicId: string;
    analysisRowId: number;
    templateRowId: number | null;
    scope: PreparationScope;
    notify: boolean;
    now: number;
  }): void {
    this.db.conn
      .prepare(
        `INSERT INTO preparation_checks(public_id, analysis_id, template_id, scope_json, notify, checked_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        c.publicId,
        c.analysisRowId,
        c.templateRowId,
        JSON.stringify({ profileCategories: c.scope.profileCategories, documentTypes: c.scope.documentTypes }),
        c.notify ? 1 : 0,
        c.now,
      );
  }

  /** 이 분석의 가장 최근 확인 (사용자가 이 API로 정한 scope) */
  latestCheck(analysisRowId: number): PreparationCheckRow | null {
    const r = this.db.conn
      .prepare(
        "SELECT public_id, template_id, scope_json FROM preparation_checks WHERE analysis_id = ? ORDER BY id DESC LIMIT 1",
      )
      .get(analysisRowId) as { public_id: string; template_id: number | null; scope_json: string } | undefined;
    if (!r) return null;
    return { publicId: r.public_id, templateRowId: r.template_id, scope: JSON.parse(r.scope_json) as PreparationScope };
  }

  /** 이 분석과 양식으로 만든 가장 최근 초안의 public_id */
  latestDraft(analysisRowId: number, templateRowId: number): string | null {
    const r = this.db.conn
      .prepare(
        `SELECT public_id FROM form_drafts WHERE analysis_id = ? AND template_id = ? AND public_id IS NOT NULL
          ORDER BY id DESC LIMIT 1`,
      )
      .get(analysisRowId, templateRowId) as { public_id: string } | undefined;
    return r?.public_id ?? null;
  }
}
