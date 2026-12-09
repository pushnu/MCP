import type { ProfileCategory, ProfileKey } from "./dto/find-fields.query.js";

/** B-01 명세의 items[] */
export interface FieldItem {
  fieldId: string;
  key: ProfileKey;
  label: string;
  category: ProfileCategory;
  value: string;
  masked: boolean;
  sourceDocumentId: string | null;
  validUntil: string | null;
  revision: number;
  confirmedAt: string;
  updatedAt: string;
}

/** B-01 명세의 Response 표를 그대로 옮긴 타입 */
export interface FieldListResponse {
  items: FieldItem[];
  profileRevision: number;
}

/** B-02 명세의 Response 표를 그대로 옮긴 타입 */
export interface SaveFieldsResponse {
  items: {
    fieldId: string;
    key: ProfileKey;
    revision: number;
    result: "CREATED" | "UPDATED" | "UNCHANGED";
  }[];
  profileRevision: number;
  invalidatedApprovals: string[];
}

/** B-03 명세의 Response 표를 그대로 옮긴 타입 */
export interface DeleteFieldResponse {
  fieldId: string;
  deleted: boolean;
  profileRevision: number;
  invalidatedApprovals: string[];
}
