import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { fromRowId } from "../common/ids.js";
import type { TemplateListResponse, TemplateResponse } from "./responses.js";
import { TemplateAssets } from "./template-assets.js";
import { TemplateRepository } from "./template.repository.js";

@Injectable()
export class TemplateService {
  constructor(
    @Inject(TemplateRepository) private readonly templates: TemplateRepository,
    @Inject(TemplateAssets) private readonly assets: TemplateAssets,
  ) {}

  /** D-01 양식 목록. 코드마다 최신 버전만, 입력 칸만 fields로 준다. */
  find(keyword?: string): TemplateListResponse {
    const needle = keyword === undefined ? null : fold(keyword);
    const rows = this.templates.latest().filter((t) => needle === null || fold(t.title).includes(needle));
    const fields = this.templates.fields(rows.map((t) => t.id));

    const items = rows.map((t): TemplateResponse => {
      const labels = this.assets.labels(t.code);
      return {
        templateId: `TPL_${t.id}`,
        name: t.title,
        version: t.version,
        format: "DOCX",
        fields: fields
          .filter((f) => f.templateId === t.id)
          .map((f) => ({
            fieldKey: f.targetKey,
            label: labels[f.targetKey] ?? f.fieldLabel,
            required: f.isRequired === 1,
            // FORM 칸(작성일 등)은 개인정보가 아니라 양식에서만 쓰는 값이다.
            profileKey: f.category === "FORM" ? null : f.fieldCode,
          })),
      };
    });
    return { items };
  }

  /**
   * E-01 승인: 양식 하나의 제목·버전과 입력 칸(target_key → field_code). 없으면 404
   * 첨부 요구사항은 칸이 아니므로 빠진다.
   */
  forApproval(templateId: string): {
    templateId: string;
    title: string;
    version: number;
    fields: { fieldKey: string; fieldCode: string }[];
  } {
    const t = this.templates.find(fromRowId("TPL", templateId));
    if (!t) throw new ApiError(404, "NOT_FOUND", "양식을 찾을 수 없습니다.");
    return {
      templateId: `TPL_${t.id}`,
      title: t.title,
      version: t.version,
      fields: this.templates.fields([t.id]).map((f) => ({ fieldKey: f.targetKey, fieldCode: f.fieldCode })),
    };
  }

  /** D-03·D-04 초안: 양식 행의 버전과 입력 칸(첨부 제외)·칸 이름. 없으면 null */
  draftFields(templateRowId: number): {
    rowId: number;
    code: string;
    title: string;
    templateId: string;
    version: number;
    fields: { fieldKey: string; fieldCode: string; label: string }[];
  } | null {
    const t = this.templates.find(templateRowId);
    if (!t) return null;
    const labels = this.assets.labels(t.code);
    return {
      rowId: t.id,
      code: t.code,
      title: t.title,
      templateId: `TPL_${t.id}`,
      version: t.version,
      fields: this.templates
        .fields([t.id])
        .map((f) => ({ fieldKey: f.targetKey, fieldCode: f.fieldCode, label: labels[f.targetKey] ?? f.fieldLabel })),
    };
  }

  /**
   * D-03 초안: draftFields와 양식 파일. 없으면 null. 파일은 TemplateAssets에서만 읽는다(동기).
   */
  forDraft(templateId: string): (NonNullable<ReturnType<TemplateService["draftFields"]>> & { docx: Buffer }) | null {
    const t = this.draftFields(fromRowId("TPL", templateId));
    if (!t) return null;
    return { ...t, docx: this.assets.load(t.code, t.version).docx };
  }
}

/** 검색 비교용: 유니코드 정규화 후 소문자 */
const fold = (text: string): string => text.normalize("NFC").toLowerCase();
