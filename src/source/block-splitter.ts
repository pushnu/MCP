export type BlockRole = "BODY" | "SIGNATURE" | "RECIPIENTS";

export interface SplitBlock {
  /** B01, B02, … */
  blockKey: string;
  role: BlockRole;
  text: string;
}

/**
 * 줄바꿈(LF)과 유니코드(NFC)를 맞추고, 줄 끝 공백을 지우고, 빈 줄을 하나로 줄인다.
 * splitBlocks(normalizeText(x))의 text를 "\n\n"으로 이어 붙이면 이 값과 같다.
 */
export function normalizeText(text: string): string {
  return text
    .replace(/^\ufeff/, "")
    .replace(/\r\n?/g, "\n")
    .normalize("NFC")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v\u00a0]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 모든 줄이 "To:", "Cc:", "받는 사람:", "수신:", "참조:"처럼 시작하면 수신자 문단이다. */
const RECIPIENT_LINE = /^(to|cc|bcc|받는\s*사람|수신자?|참조)\s*[:：]/i;
/** 메일 서명 구분선("--" 또는 "-- ") */
const SIGNATURE_DELIMITER = /^-- ?$/;

const blockKey = (ordinal: number): string => `B${String(ordinal).padStart(2, "0")}`;

/** 정규화한 본문을 빈 줄 기준 문단으로 나눈다. 서명 구분선 뒤의 문단은 모두 서명이다. */
export function splitBlocks(normalized: string): SplitBlock[] {
  if (normalized === "") return [];
  let inSignature = false;
  return normalized.split("\n\n").map((text, i) => {
    const lines = text.split("\n");
    if (SIGNATURE_DELIMITER.test(lines[0]!)) inSignature = true;
    const role: BlockRole = inSignature
      ? "SIGNATURE"
      : lines.every((line) => RECIPIENT_LINE.test(line))
        ? "RECIPIENTS"
        : "BODY";
    return { blockKey: blockKey(i + 1), role, text };
  });
}
