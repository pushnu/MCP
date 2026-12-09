import type { AuditLogItem } from "../api/types";

/** I-03 action을 화면 문구로. 목록에 없는 action은 코드를 그대로 보여준다. */
const ACTION_LABELS: Record<string, string> = {
  APPROVAL_CREATED: "승인 요청",
  APPROVAL_DECIDED: "승인 결정",
  DRAFT_CREATED: "서류 초안 만들기",
  DRAFT_EXPORTED: "서류 초안 내보내기",
  EVENT_CREATED: "일정 등록",
  EVENT_UPDATED: "일정 변경",
  EVENT_DELETED: "일정 삭제",
  AI_TRANSFER: "외부 AI로 보내기",
  TOOL_CALL: "AI 도구 호출",
};

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function resultLabel(result: AuditLogItem["result"]): string {
  return result === "SUCCEEDED" ? "완료" : result === "FAILED" ? "실패" : "차단";
}

/** 일정 후보 확인이 필요한 까닭(G-03 confirmationReasons). */
const REASON_LABELS: Record<string, string> = {
  TIME_MISSING: "시간이 적혀 있지 않아요",
  TIMEZONE_UNCLEAR: "시간대가 분명하지 않아요",
  DATE_AMBIGUOUS: "날짜가 분명하지 않아요",
  EVIDENCE_WEAK: "메일에서 근거를 찾기 어려워요",
  CANCELLED: "취소된 일정이에요",
};

export function reasonLabel(code: string): string {
  return REASON_LABELS[code] ?? code;
}

/** G-06 판정. */
export function verdictLabel(verdict: string): string {
  switch (verdict) {
    case "OK":
      return "겹치는 일정이 없어요.";
    case "DUPLICATE":
      return "이미 같은 일정이 있어요.";
    case "CONFLICT":
      return "다른 일정과 시간이 겹쳐요.";
    case "NEEDS_CONFIRMATION":
      return "날짜나 시간을 먼저 확인해 주세요.";
    default:
      return verdict;
  }
}
