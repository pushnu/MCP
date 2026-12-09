import { cleanFileName } from "../document-vault/file-type.js";
import type { ExtractedAttachment } from "../source/text-extractor.js";
import { htmlToText } from "../source/text-extractor.js";
import { flattenParts, header, type GmailPart } from "./gmail.client.js";

/** Content-Type 머리글의 charset. 없으면 null */
function charsetOf(part: GmailPart): string | null {
  const m = /charset\s*=\s*"?([^";\s]+)"?/i.exec(header(part, "Content-Type") ?? "");
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * 파트 본문(base64url)을 글로 바꾼다. UTF-8로 먼저 읽고, 맞지 않으면 선언된 charset(EUC-KR 등)으로 읽는다.
 * Gmail이 이미 UTF-8로 바꿔 준 경우와 원래 바이트를 준 경우를 모두 받는다.
 */
export function decodePartText(part: GmailPart): string {
  const bytes = Buffer.from(part.body?.data ?? "", "base64url");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const charset = charsetOf(part);
    try {
      return new TextDecoder(charset ?? "utf-8").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

const isAttachmentPart = (p: GmailPart): boolean =>
  (p.filename ?? "") !== "" || /^\s*attachment/i.test(header(p, "Content-Disposition") ?? "");

/** 본문 글. text/plain을 우선하고, 없으면 HTML에서 글만 뽑는다. 없으면 "" */
export function bodyText(payload: GmailPart | undefined): string {
  const parts = flattenParts(payload).filter((p) => !isAttachmentPart(p) && p.body?.data !== undefined);
  const plain = parts.find((p) => (p.mimeType ?? "").toLowerCase() === "text/plain");
  if (plain) return decodePartText(plain);
  const html = parts.find((p) => (p.mimeType ?? "").toLowerCase() === "text/html");
  return html ? htmlToText(decodePartText(html)) : "";
}

/** 첨부 목록. 이름의 경로 문자는 지운다(저장 위치와 무관하게 이름만 쓴다). */
export function attachmentList(payload: GmailPart | undefined): ExtractedAttachment[] {
  return flattenParts(payload)
    .filter((p) => (p.filename ?? "") !== "")
    .map((p) => ({
      fileName: cleanFileName(p.filename!),
      mimeType: (p.mimeType ?? "application/octet-stream").toLowerCase(),
      sizeBytes: p.body?.size ?? 0,
      partId: p.partId ?? "",
    }));
}

/** 파트 번호로 파트를 찾는다. */
export function findPart(payload: GmailPart | undefined, partId: string): GmailPart | null {
  return flattenParts(payload).find((p) => p.partId === partId) ?? null;
}
