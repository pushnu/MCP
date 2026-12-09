import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TrashStore } from "./trash-store";

describe("TrashStore", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "roby-trash-"));
    file = join(dir, "nested", "trash.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("파일이 없으면 빈 목록이다", () => {
    expect(new TrashStore(file).list()).toEqual([]);
  });

  it("추가와 제거를 파일에 적고 같은 ID는 한 번만 둔다", () => {
    const store = new TrashStore(file);
    store.add("doc_1");
    store.add("doc_2");
    expect(store.add("doc_1")).toEqual(["doc_1", "doc_2"]);
    expect(new TrashStore(file).list()).toEqual(["doc_1", "doc_2"]);
    expect(store.remove("doc_1")).toEqual(["doc_2"]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ documentIds: ["doc_2"] });
  });

  it.each(["", "../doc", "doc 1", 1, null, "a".repeat(65)])("형식이 아닌 ID는 받지 않는다 (%#)", (id) => {
    expect(() => new TrashStore(file).add(id)).toThrow("문서 ID 형식이 아닙니다.");
  });

  it("깨진 파일이나 형식이 아닌 값은 무시한다", () => {
    const store = new TrashStore(join(dir, "trash.json"));
    writeFileSync(join(dir, "trash.json"), "{not json", "utf8");
    expect(store.list()).toEqual([]);
    writeFileSync(join(dir, "trash.json"), JSON.stringify({ documentIds: ["doc_1", 3, "../x"] }), "utf8");
    expect(store.list()).toEqual(["doc_1"]);
  });
});
