export type FileType = "pdf" | "jpg" | "png" | "docx" | "txt";

export const MIME_TYPES: Record<FileType, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
};

const EXTENSIONS: Record<string, FileType> = {
  pdf: "pdf",
  jpg: "jpg",
  jpeg: "jpg",
  png: "png",
  docx: "docx",
  txt: "txt",
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG = Buffer.from([0xff, 0xd8, 0xff]);
const PDF = Buffer.from("%PDF-");
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const startsWith = (content: Buffer, magic: Buffer): boolean =>
  content.length >= magic.length && content.subarray(0, magic.length).equals(magic);

/** ZIP 중앙 디렉터리의 파일 이름 목록. ZIP 구조가 아니면 null */
export function zipEntryNames(content: Buffer): string[] | null {
  // 끝 레코드(EOCD)는 마지막 22바이트 + 주석(최대 65535바이트) 안에 있다.
  const min = Math.max(0, content.length - 22 - 0xffff);
  for (let i = content.length - 22; i >= min; i--) {
    if (content.readUInt32LE(i) !== 0x06054b50) continue;
    const count = content.readUInt16LE(i + 10);
    let p = content.readUInt32LE(i + 16);
    const names: string[] = [];
    for (let n = 0; n < count; n++) {
      if (p + 46 > content.length || content.readUInt32LE(p) !== 0x02014b50) return null;
      const nameLen = content.readUInt16LE(p + 28);
      const extraLen = content.readUInt16LE(p + 30);
      const commentLen = content.readUInt16LE(p + 32);
      if (p + 46 + nameLen > content.length) return null;
      names.push(content.subarray(p + 46, p + 46 + nameLen).toString("utf8"));
      p += 46 + nameLen + extraLen + commentLen;
    }
    return names;
  }
  return null;
}

/** NUL이 없고 올바른 UTF-8이면 텍스트로 본다. */
function isText(content: Buffer): boolean {
  if (content.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(content);
    return true;
  } catch {
    return false;
  }
}

function sniff(content: Buffer, expected: FileType): boolean {
  switch (expected) {
    case "pdf":
      return startsWith(content, PDF);
    case "jpg":
      return startsWith(content, JPG);
    case "png":
      return startsWith(content, PNG);
    case "docx":
      return startsWith(content, ZIP) && (zipEntryNames(content)?.includes("word/document.xml") ?? false);
    case "txt":
      return isText(content);
  }
}

/**
 * 확장자와 앞부분 바이트가 함께 맞을 때만 형식을 돌려준다.
 * 지원하지 않는 확장자, 빈 파일, 확장자와 다른 내용이면 null
 */
export function detectFileType(content: Buffer, fileName: string): FileType | null {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0 || content.length === 0) return null;
  const expected = EXTENSIONS[fileName.slice(dot + 1).toLowerCase()];
  if (!expected) return null;
  return sniff(content, expected) ? expected : null;
}

/**
 * multer(busboy)는 파일 이름을 latin1로 읽는다. UTF-8로 복원하고 경로 부분과 쓸 수 없는 문자를 지운다.
 * 이미 UTF-8로 읽힌 이름(latin1 범위 밖 글자가 있으면)은 그대로 둔다.
 */
export function cleanFileName(raw: string): string {
  let name = raw;
  if (Array.from(raw).every((ch) => ch.charCodeAt(0) <= 0xff)) {
    const decoded = Buffer.from(raw, "latin1").toString("utf8");
    if (!decoded.includes("\ufffd")) name = decoded;
  }
  name = name.split(/[\\/]/).pop() ?? "";
  // 제어 문자와 Windows에서 쓸 수 없는 문자를 지운다.
  name = Array.from(name)
    .filter((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f && !'<>:"|?*'.includes(ch))
    .join("")
    .trim();
  if (name === "" || name === "." || name === "..") return "file";
  return name.slice(0, 255);
}
