import { inflateRawSync } from "node:zlib";
import PostalMime from "postal-mime";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import { detectFileType, zipEntryNames } from "../document-vault/file-type.js";

export type SourceFileType = "txt" | "pdf" | "docx" | "eml";

export const SOURCE_MIME_TYPES: Record<SourceFileType, string> = {
  txt: "text/plain",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  eml: "message/rfc822",
};

export interface ExtractedAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Gmail 메일의 파트 번호(F-06). 첨부를 나중에 받을 때 다시 받은 메일에서 이 번호로 찾는다. */
  partId?: string;
}

export interface Extracted {
  text: string;
  /** EML에 붙은 첨부. 내용은 가져오지 않고 목록만 쓴다. */
  attachments: ExtractedAttachment[];
}

/** 압축을 푼 DOCX 본문(document.xml)의 최대 크기. 압축 폭탄을 막는다. */
const MAX_INFLATED_BYTES = 20 * 1024 * 1024;

/** RFC 5322 머리글 줄("Name: value") */
const HEADER_LINE = /^[!-9;-~]+:/;

/** .eml은 확장자가 맞고, NUL이 없고, 첫 줄이 메일 머리글일 때만 받는다. */
function isEml(content: Buffer, fileName: string): boolean {
  if (!fileName.toLowerCase().endsWith(".eml") || content.length === 0 || content.includes(0)) return false;
  const firstLine = content.subarray(0, 1000).toString("latin1").split(/\r?\n/, 1)[0] ?? "";
  return HEADER_LINE.test(firstLine);
}

/** 확장자와 내용이 함께 맞는 출처 파일 형식. 지원하지 않으면 null */
export function detectSourceFileType(content: Buffer, fileName: string): SourceFileType | null {
  if (fileName.toLowerCase().endsWith(".eml")) return isEml(content, fileName) ? "eml" : null;
  const type = detectFileType(content, fileName);
  return type === "txt" || type === "pdf" || type === "docx" ? type : null;
}

/** ZIP에서 파일 하나를 꺼낸다. 없거나 읽을 수 없으면 null */
export function readZipEntry(content: Buffer, name: string): Buffer | null {
  if (!zipEntryNames(content)?.includes(name)) return null;
  const min = Math.max(0, content.length - 22 - 0xffff);
  for (let i = content.length - 22; i >= min; i--) {
    if (content.readUInt32LE(i) !== 0x06054b50) continue;
    const count = content.readUInt16LE(i + 10);
    let p = content.readUInt32LE(i + 16);
    for (let n = 0; n < count; n++) {
      const method = content.readUInt16LE(p + 10);
      const compressedSize = content.readUInt32LE(p + 20);
      const nameLen = content.readUInt16LE(p + 28);
      const extraLen = content.readUInt16LE(p + 30);
      const commentLen = content.readUInt16LE(p + 32);
      const localOffset = content.readUInt32LE(p + 42);
      if (content.subarray(p + 46, p + 46 + nameLen).toString("utf8") === name) {
        if (localOffset + 30 > content.length || content.readUInt32LE(localOffset) !== 0x04034b50) return null;
        const start =
          localOffset + 30 + content.readUInt16LE(localOffset + 26) + content.readUInt16LE(localOffset + 28);
        const data = content.subarray(start, start + compressedSize);
        if (data.length !== compressedSize) return null;
        if (method === 0) return Buffer.from(data);
        if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_INFLATED_BYTES });
        return null;
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  }
  return null;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** XML·HTML 문자 참조를 푼다. 모르는 이름은 그대로 둔다. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "";
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

/** 영문 대문자만 소문자로 바꾼다. 길이가 그대로라 위치를 원문에 그대로 쓸 수 있다. */
const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** 여는 태그부터 닫는 태그까지 지운다. 닫는 태그가 없으면 끝까지 지운다. 정규식 되돌림 없이 한 번 훑는다. */
function dropElements(html: string, tags: string[]): string {
  let out = html;
  for (const tag of tags) {
    const lower = asciiLower(out);
    const parts: string[] = [];
    let pos = 0;
    for (;;) {
      const open = lower.indexOf(`<${tag}`, pos);
      if (open < 0) break;
      const after = lower[open + tag.length + 1];
      // <scripts> 같은 다른 이름은 건너뛴다.
      if (after !== undefined && /[a-z0-9-]/.test(after)) {
        parts.push(out.slice(pos, open + 1));
        pos = open + 1;
        continue;
      }
      parts.push(out.slice(pos, open));
      const close = lower.indexOf(`</${tag}`, open);
      if (close < 0) {
        pos = out.length;
        break;
      }
      const end = lower.indexOf(">", close);
      pos = end < 0 ? out.length : end + 1;
    }
    parts.push(out.slice(pos));
    out = parts.join("");
  }
  return out;
}

/** HTML에서 글만 남긴다. 스크립트·스타일은 버리고 외부 이미지·링크는 불러오지 않는다. */
export function htmlToText(html: string): string {
  let s = html.replace(/<!--[\s\S]*?-->/g, "");
  s = dropElements(s, ["head", "script", "style", "title", "noscript", "template", "svg", "iframe", "object"]);
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(p|div|li|tr|h[1-6]|blockquote|pre|table|ul|ol|section|article|header|footer)\s*>/gi, "\n\n");
  s = s.replace(/<\/(td|th)\s*>/gi, "\t");
  s = s.replace(/<[^>]*>/g, "");
  return decodeEntities(s);
}

/** DOCX 본문(document.xml)의 글. 문단마다 빈 줄로 나눈다. 고친 흔적·필드 코드는 버린다. */
function docxText(content: Buffer): string | null {
  const xml = readZipEntry(content, "word/document.xml")?.toString("utf8");
  if (xml === undefined) return null;
  const s = xml
    .replace(/<w:(delText|instrText)\b[^>]*>[^<]*<\/w:\1>/g, "")
    .replace(/<w:tab\s*\/>/g, "\t")
    .replace(/<w:(br|cr)\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n\n")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(s);
}

async function pdfText(content: Buffer): Promise<string> {
  // 글꼴을 불러오지 않고 글만 읽는다.
  const doc = await getDocumentProxy(new Uint8Array(content), {
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const { text } = await extractPdfText(doc, { mergePages: true });
    return text;
  } finally {
    await doc.loadingTask.destroy();
  }
}

async function emlText(content: Buffer): Promise<Extracted> {
  const mail = await PostalMime.parse(content, { attachmentEncoding: "arraybuffer" });
  const text = mail.text ?? (mail.html ? htmlToText(mail.html) : "");
  const attachments = mail.attachments
    .filter((a) => a.disposition !== "inline")
    .map((a) => ({
      fileName: a.filename ?? "file",
      mimeType: a.mimeType,
      sizeBytes: typeof a.content === "string" ? Buffer.byteLength(a.content) : a.content.byteLength,
    }));
  return { text, attachments };
}

/** 파일에서 글을 뽑는다. 읽을 수 없으면 null */
export async function extractText(content: Buffer, type: SourceFileType): Promise<Extracted | null> {
  try {
    switch (type) {
      case "txt":
        return { text: content.toString("utf8"), attachments: [] };
      case "pdf":
        return { text: await pdfText(content), attachments: [] };
      case "docx": {
        const text = docxText(content);
        return text === null ? null : { text, attachments: [] };
      }
      case "eml":
        return await emlText(content);
    }
  } catch {
    // 깨진 파일. 내용이 담길 수 있어 오류 메시지를 남기지 않는다.
    return null;
  }
}
