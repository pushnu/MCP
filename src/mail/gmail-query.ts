import type { SearchMailQuery } from "./dto/search-mail.query.js";

/** 일정 관련 메일을 고르는 키워드 묶음(F-05 명세 예시) */
export const SCHEDULE_KEYWORDS = "(일정 OR 마감 OR 기한 OR 참가 OR 안내 OR 신청 OR 접수 OR filename:ics)";

/** 사용자 글을 따옴표 안에 넣는다. 따옴표·제어 문자는 지워 다른 조건을 바꾸지 못하게 한다. */
const quoteSafe = (value: string): string =>
  Array.from(value, (ch) => (ch === '"' || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

const gmailDate = (date: string): string => date.replaceAll("-", "/");

/**
 * Gmail 검색식을 만든다. q가 있으면 그대로 쓴다(고급).
 * 없으면 keywords를 공백으로 나눠 각각 따옴표로 감싸고 from·after·before·has:attachment를 붙인다.
 * scheduleOnly면 일정 키워드 묶음을 괄호로 더한다.
 */
export function buildGmailQuery(q: SearchMailQuery): string {
  if (q.q !== undefined) return q.q;
  const parts: string[] = [];
  for (const word of (q.keywords ?? "").split(/\s+/)) {
    const safe = quoteSafe(word);
    if (safe !== "") parts.push(`"${safe}"`);
  }
  if (q.from !== undefined) {
    const safe = quoteSafe(q.from);
    if (safe !== "") parts.push(`from:"${safe}"`);
  }
  if (q.after !== undefined) parts.push(`after:${gmailDate(q.after)}`);
  if (q.before !== undefined) parts.push(`before:${gmailDate(q.before)}`);
  if (q.hasAttachment === true) parts.push("has:attachment");
  if (q.scheduleOnly) parts.push(SCHEDULE_KEYWORDS);
  return parts.join(" ");
}
