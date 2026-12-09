import { formatStamp } from "./time";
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

/** B-01 개인정보 키. 표시 순서도 이 순서다. CUSTOM은 사용자가 이름을 쓴다. */
export const PROFILE_KEYS = [
  { key: "NAME", label: "이름", category: "BASIC" },
  { key: "BIRTH_DATE", label: "생년월일", category: "BASIC" },
  { key: "PHONE", label: "연락처", category: "CONTACT" },
  { key: "EMAIL", label: "이메일", category: "CONTACT" },
  { key: "ADDRESS", label: "주소", category: "CONTACT" },
  { key: "SCHOOL", label: "학교", category: "EDUCATION" },
  { key: "STUDENT_ID", label: "학번", category: "EDUCATION" },
  { key: "MAJOR", label: "전공", category: "EDUCATION" },
  { key: "BANK_ACCOUNT", label: "계좌번호", category: "FINANCE" },
  { key: "CUSTOM", label: "직접 입력", category: "ETC" },
] as const;

export type ProfileKey = (typeof PROFILE_KEYS)[number]["key"];

export const PROFILE_CATEGORIES = [
  { category: "BASIC", label: "기본" },
  { category: "CONTACT", label: "연락처" },
  { category: "EDUCATION", label: "학력" },
  { category: "CAREER", label: "경력" },
  { category: "FINANCE", label: "금융" },
  { category: "ETC", label: "기타" },
] as const;

export type ProfileCategory = (typeof PROFILE_CATEGORIES)[number]["category"];

export function categoryLabel(category: string): string {
  return PROFILE_CATEGORIES.find((c) => c.category === category)?.label ?? category;
}

export function profileKeyOf(key: string) {
  return PROFILE_KEYS.find((k) => k.key === key);
}

/** G-01·G-02 결과 한 줄 */
export function importSummary(
  from: string,
  r: { totalEvents: number; createdCandidates: number; updatedCandidates: number; skippedDuplicates: number },
): string {
  return `${from}에서 일정 ${r.totalEvents}개를 확인했어요. 새 후보 ${r.createdCandidates}개, 바뀐 후보 ${r.updatedCandidates}개, 중복 ${r.skippedDuplicates}개.`;
}

/** B-04 문서 종류 */
export const DOCUMENT_TYPES = [
  { docType: "ID_CARD", label: "신분증" },
  { docType: "RESUME", label: "이력서" },
  { docType: "CERTIFICATE", label: "증명서" },
  { docType: "TRANSCRIPT", label: "성적증명서" },
  { docType: "ASSIGNMENT", label: "과제" },
  { docType: "PHOTO", label: "사진" },
  { docType: "ETC", label: "기타" },
] as const;

export function docTypeLabel(docType: string): string {
  return DOCUMENT_TYPES.find((d) => d.docType === docType)?.label ?? docType;
}

const PREP_STATUS: Record<string, string> = {
  READY: "준비됨",
  MISSING: "없음",
  EXPIRED: "기한 지남",
  ISSUE_TOO_OLD: "발급일 오래됨",
  OUT_OF_SCOPE: "조회 범위 밖",
  NOT_READY: "부족함",
  CHECK_NEEDED: "확인 필요",
  NOT_REQUIRED: "필요 없음",
  PARTIALLY_READY: "일부 준비",
  TO_BE_DRAFTED: "작성 예정",
  DRAFTED: "초안 있음",
  NO_TEMPLATE: "양식 없음",
};

/** D-02·D-04 상태 이름 */
export function prepStatusLabel(status: string): string {
  return PREP_STATUS[status] ?? status;
}

const DIFF_FIELDS: Record<string, string> = {
  title: "제목",
  start: "시작",
  end: "종료",
  allDay: "종일",
  timeZone: "시간대",
  location: "장소",
  description: "설명",
};

/** G-04 diff 필드 이름 */
export function diffFieldLabel(field: string): string {
  return DIFF_FIELDS[field] ?? field;
}

/** G-04 diff 값. 시각은 한국 시간으로, 없으면 '없음' */
export function diffValue(field: string, value: string | boolean | null): string {
  if (value === null || value === "") return "없음";
  if (typeof value === "boolean") return value ? "예" : "아니오";
  if ((field === "start" || field === "end") && value.includes("T")) return formatStamp(value);
  return value;
}
