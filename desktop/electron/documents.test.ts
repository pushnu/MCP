import { describe, expect, it } from "vitest";
import { buildDocumentForm, MAX_FILES } from "./documents";

const bytes = new Uint8Array([1, 2, 3]);

describe("buildDocumentForm", () => {
  it("파일마다 MIME을 붙이고 제목은 확장자를 뺀 이름으로 둔다", async () => {
    const form = buildDocumentForm([
      { path: "/home/roby/직무교육 안내.PDF", content: bytes },
      { path: "/home/roby/사진.jpeg", content: bytes },
    ]);
    const files = form.getAll("files") as File[];
    expect(files.map((f) => f.type)).toEqual(["application/pdf", "image/jpeg"]);
    expect(files[1]?.name).toBe("사진.jpeg");
    expect(JSON.parse(form.get("metadata") as string)).toEqual([
      { title: "직무교육 안내", docType: "ETC" },
      { title: "사진", docType: "ETC" },
    ]);
    expect(new Uint8Array(await files[0]!.arrayBuffer())).toEqual(bytes);
  });

  it("지원하지 않는 확장자는 받지 않는다", () => {
    expect(() => buildDocumentForm([{ path: "/a/run.exe", content: bytes }])).toThrow("지원하지 않는 파일 형식입니다.");
  });

  it("파일 수는 1~10개다", () => {
    expect(() => buildDocumentForm([])).toThrow();
    const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ path: `/a/${i}.txt`, content: bytes }));
    expect(() => buildDocumentForm(many)).toThrow();
  });
});
