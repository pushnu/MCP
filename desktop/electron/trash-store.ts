import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * '휴지통으로 옮기기'한 문서 ID를 이 PC의 앱 데이터 폴더에 적어 둔다.
 * 백엔드에는 휴지통 API가 없어(B-08은 바로 삭제), 옮긴 문서는 화면에서만 숨기고
 * '영구 삭제'할 때 B-08을 부른다. 문서 ID만 적고 파일 이름·내용은 적지 않는다.
 */
export class TrashStore {
  constructor(private readonly filePath: string) {}

  list(): string[] {
    if (!existsSync(this.filePath)) return [];
    try {
      const data = JSON.parse(readFileSync(this.filePath, "utf8")) as { documentIds?: unknown };
      return Array.isArray(data.documentIds)
        ? data.documentIds.filter((id): id is string => typeof id === "string" && DOCUMENT_ID.test(id))
        : [];
    } catch {
      return [];
    }
  }

  add(id: unknown): string[] {
    const docId = checkId(id);
    const ids = this.list();
    if (!ids.includes(docId)) ids.push(docId);
    this.save(ids);
    return ids;
  }

  remove(id: unknown): string[] {
    const docId = checkId(id);
    const ids = this.list().filter((x) => x !== docId);
    this.save(ids);
    return ids;
  }

  private save(ids: string[]): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify({ documentIds: ids }), "utf8");
    renameSync(tmp, this.filePath);
  }
}

function checkId(id: unknown): string {
  if (typeof id !== "string" || !DOCUMENT_ID.test(id)) throw new Error("문서 ID 형식이 아닙니다.");
  return id;
}
