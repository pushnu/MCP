/** form_drafts.input_ciphertext: 칸별 입력 값과 근거 항목 */
export interface DraftInputEnvelope {
  fields: { fieldKey: string; value: string; profileFieldId: string; revision: number }[];
}

/** AAD = "form_drafts|public_id|1|칸". 초안은 버전이 없어 1을 쓴다. */
export const draftInputAad = (publicId: string): string => `form_drafts|${publicId}|1|input`;
export const draftFileAad = (publicId: string): string => `form_drafts|${publicId}|1|file`;
