import { posix } from "node:path";

/**
 * 저장 대화상자의 기본 이름. 화면이 준 값은 이름만 쓰고 경로·예약 문자는 뺀다.
 * Windows가 받지 않는 글자(\ / : * ? " < > |)와 제어 문자를 _로 바꾼다.
 */
export function safeFileName(raw: unknown): string {
  if (typeof raw !== "string") return "document";
  // Windows의 basename은 "a:"를 드라이브로 읽어 버리므로, 역슬래시를 /로 바꾼 뒤 posix로 자른다.
  const name = posix
    .basename(raw.replaceAll("\\", "/"))
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\\/:*?"<>|]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 150);
  return name === "" ? "document" : name;
}
