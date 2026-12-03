import { ApiError } from "./api-error.js";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
export type IdPrefix =
  "VLT" | "DOC" | "SRC" | "ATT" | "PRV" | "ANL" | "PRP" | "DRF" | "APR" | "CND" | "EVT" | "IMP" | "NTF" | "LOG";

/** DB의 public_id(UUID) ↔ API ID. 행 번호는 API에 내보내지 않는다. */
export const toApiId = (prefix: IdPrefix, uuid: string): string => `${prefix}_${uuid}`;

export function fromApiId(prefix: IdPrefix, id: string): string {
  const m = new RegExp(`^${prefix}_(${UUID})$`).exec(id);
  if (!m) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
  return m[1]!;
}

/** 양식(TPL)과 양식 요구사항(FRQ)은 지우지 않으므로 행 번호를 그대로 쓴다. */
export function fromRowId(prefix: "TPL" | "FRQ", id: string): number {
  const m = new RegExp(`^${prefix}_([1-9]\\d{0,14})$`).exec(id);
  if (!m) throw new ApiError(404, "NOT_FOUND", "요청한 리소스를 찾을 수 없습니다.");
  return Number(m[1]);
}
