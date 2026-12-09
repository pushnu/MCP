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

export type InputStatus = "READY" | "MISSING" | "EXPIRED" | "OUT_OF_SCOPE";
export type AttachmentStatus = "READY" | "MISSING" | "EXPIRED" | "ISSUE_TOO_OLD" | "OUT_OF_SCOPE";
export type GroupStatus = "READY" | "NOT_READY" | "CHECK_NEEDED" | "NOT_REQUIRED";

export interface InputInfoItemResponse {
  requirementId: string;
  key: string | null;
  label: string;
  required: boolean;
  status: InputStatus;
  profileFieldId: string | null;
  maskedValue: string | null;
  usedInFormIds: string[];
}

export interface AttachmentItemResponse {
  requirementId: string;
  name: string;
  docType: string;
  required: boolean;
  status: AttachmentStatus;
  documentId: string | null;
  documentVersion: number | null;
  expiresAt: string | null;
  issuedAt: string | null;
  maxIssueAgeDays: number | null;
}

export interface PreparationGroup<T> {
  status: GroupStatus;
  readyCount: number;
  missingCount: number;
  items: T[];
}

export interface PreparationFormResponse {
  requirementId: string | null;
  name: string;
  templateId: string | null;
  status: "TO_BE_DRAFTED" | "DRAFTED" | "NO_TEMPLATE";
  draftId: string | null;
  inputRequirementIds: string[];
}

export interface PreparationResponse {
  checkId: string;
  analysisId: string;
  overall: "READY" | "PARTIALLY_READY" | "NOT_READY";
  inputInfo: PreparationGroup<InputInfoItemResponse>;
  attachments: PreparationGroup<AttachmentItemResponse>;
  forms: PreparationFormResponse[];
  notifications: { notificationId: string; type: "MISSING_INFO" | "MISSING_ATTACHMENT"; title: string }[];
  checkedAt: string;
}

export interface DraftFilledField {
  fieldKey: string;
  label: string;
  maskedValue: string;
}

export interface DraftEmptyField {
  fieldKey: string;
  label: string;
  reason: "NOT_IN_APPROVAL";
}

export interface CreateDraftResponse {
  draftId: string;
  analysisId: string | null;
  templateId: string;
  templateVersion: number;
  status: "CREATED";
  filledFields: DraftFilledField[];
  emptyFields: DraftEmptyField[];
  approvalId: string;
  createdAt: string;
}

export interface DraftFieldResponse {
  fieldKey: string;
  label: string;
  value: string | null;
  masked: boolean;
  source: { profileFieldId: string; revision: number } | null;
}

export interface DraftMissingItem {
  type: "INPUT" | "ATTACHMENT";
  requirementId: string;
  label: string;
  reason: Exclude<AttachmentStatus, "READY" | "OUT_OF_SCOPE">;
}

export interface DraftResponse {
  draftId: string;
  analysisId: string | null;
  approvalId: string;
  templateId: string;
  templateVersion: number;
  status: "CREATED" | "EXPORTED";
  fields: DraftFieldResponse[];
  emptyFields: DraftEmptyField[];
  missing: DraftMissingItem[];
  exports: { fileName: string; exportedAt: string }[];
  createdAt: string;
}
