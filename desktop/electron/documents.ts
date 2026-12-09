import { basename, extname } from "node:path";

/** B-04가 받는 형식. 확장자로 MIME을 정한다. 실제 형식 검사는 백엔드가 파일 내용으로 다시 한다. */
const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
};

export const DOCUMENT_EXTENSIONS = Object.keys(MIME_BY_EXT).map((ext) => ext.slice(1));

/** 출처 원문(C-01 *_FILE)과 ICS(G-01)에서 더 받는 형식 */
const MORE_MIME_BY_EXT: Record<string, string> = {
  ".eml": "message/rfc822",
  ".ics": "text/calendar",
};

/** 한 번에 보낼 수 있는 파일 수(B-04: 1~10개). */
export const MAX_FILES = 10;

export interface PickedFile {
  path: string;
  content: Uint8Array;
}

/**
 * 고른 파일로 B-04 요청 본문을 만든다.
 * 문서 제목은 확장자를 뺀 파일 이름, 종류는 ETC로 둔다(화면 디자인에 종류 입력이 없다).
 */
export function buildDocumentForm(files: PickedFile[]): FormData {
  if (files.length < 1 || files.length > MAX_FILES) throw new Error(`파일은 1~${MAX_FILES}개까지 고를 수 있습니다.`);
  const form = new FormData();
  const metadata = files.map((f) => {
    const name = basename(f.path);
    const ext = extname(name).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (mime === undefined) throw new Error("지원하지 않는 파일 형식입니다.");
    form.append("files", new Blob([f.content], { type: mime }), name);
    return { title: titleOf(name, ext), docType: "ETC" };
  });
  form.append("metadata", JSON.stringify(metadata));
  return form;
}

function titleOf(name: string, ext: string): string {
  const title = name.slice(0, name.length - ext.length).trim() || name;
  return title.slice(0, 100);
}

/**
 * 파일 하나와 글자 칸으로 multipart 본문을 만든다(B-07 새 버전, C-01 원문 파일, G-01 ICS).
 * 파일 칸 이름은 백엔드와 같이 "file"이다. 확장자는 allowed 안에 있어야 한다.
 */
export function buildSingleFileForm(
  file: PickedFile,
  allowed: readonly string[],
  fields: Record<string, string>,
): FormData {
  const name = basename(file.path);
  const ext = extname(name).toLowerCase();
  const mime = MIME_BY_EXT[ext] ?? MORE_MIME_BY_EXT[ext];
  if (!allowed.includes(ext.slice(1)) || mime === undefined) throw new Error("지원하지 않는 파일 형식입니다.");
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("file", new Blob([file.content], { type: mime }), name);
  return form;
}

/** C-01 원문 파일의 제목: 확장자를 뺀 파일 이름(최대 300자) */
export function sourceTitleOf(path: string): string {
  const name = basename(path);
  const title = name.slice(0, name.length - extname(name).length).trim() || name;
  return title.slice(0, 300);
}
