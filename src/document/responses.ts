export interface TemplateFieldResponse {
  fieldKey: string;
  label: string;
  required: boolean;
  profileKey: string | null;
}

export interface TemplateResponse {
  templateId: string;
  name: string;
  version: number;
  format: "DOCX";
  fields: TemplateFieldResponse[];
}

export interface TemplateListResponse {
  items: TemplateResponse[];
}
