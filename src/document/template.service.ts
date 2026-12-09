import { Inject, Injectable } from "@nestjs/common";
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
}

/** 검색 비교용: 유니코드 정규화 후 소문자 */
const fold = (text: string): string => text.normalize("NFC").toLowerCase();
