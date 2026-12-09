import type { AuditAction } from "./audit.types.js";

type Result = "SUCCEEDED" | "FAILED" | "BLOCKED";

/** 동작별 [성공, 실패, 차단] 문구. 기록에는 코드만 있고 문구는 조회할 때 만든다. */
const MESSAGES: Record<AuditAction, [string, string, string]> = {
  APPROVAL_CREATED: ["승인 요청을 만들었습니다.", "승인 요청을 만들지 못했습니다.", "승인 요청을 차단했습니다."],
  APPROVAL_DECIDED: [
    "승인 요청에 대한 결정을 기록했습니다.",
    "승인 결정을 기록하지 못했습니다.",
    "승인 결정을 차단했습니다.",
  ],
  DRAFT_CREATED: ["서류 초안을 만들었습니다.", "서류 초안을 만들지 못했습니다.", "서류 초안 작성을 차단했습니다."],
  DRAFT_EXPORTED: [
    "서류 초안을 파일로 내보냈습니다.",
    "서류 초안을 내보내지 못했습니다.",
    "서류 초안 내보내기를 차단했습니다.",
  ],
  DOCUMENT_EXPORTED: [
    "보관 문서를 파일로 내보냈습니다.",
    "보관 문서를 내보내지 못했습니다.",
    "보관 문서 내보내기를 차단했습니다.",
  ],
  EVENT_CREATED: ["일정을 등록했습니다.", "일정을 등록하지 못했습니다.", "일정 등록을 차단했습니다."],
  EVENT_UPDATED: ["일정을 수정했습니다.", "일정을 수정하지 못했습니다.", "일정 수정을 차단했습니다."],
  EVENT_DELETED: ["일정을 삭제했습니다.", "일정을 삭제하지 못했습니다.", "일정 삭제를 차단했습니다."],
  AI_TRANSFER: ["가린 본문을 AI 분석에 보냈습니다.", "AI 분석 전송에 실패했습니다.", "AI 분석 전송을 차단했습니다."],
  TOOL_CALL: ["AI 도구 요청을 처리했습니다.", "AI 도구 요청을 처리하지 못했습니다.", "AI 도구 요청을 차단했습니다."],
};

const INDEX: Record<Result, number> = { SUCCEEDED: 0, FAILED: 1, BLOCKED: 2 };

/** usedFields는 항목 이름(값이 아님)이다. */
export function auditMessage(
  action: AuditAction,
  result: Result,
  reasonCode: string | null,
  usedFields: string[],
): string {
  if (action === "TOOL_CALL" && result === "BLOCKED" && reasonCode === "SCOPE_MISMATCH") {
    return usedFields.length > 0
      ? `승인되지 않은 정보(${usedFields.join(", ")}) 조회 요청을 차단했습니다.`
      : "승인되지 않은 범위의 조회 요청을 차단했습니다.";
  }
  return MESSAGES[action][INDEX[result]];
}
