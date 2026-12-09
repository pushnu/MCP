import { describe, expect, it } from "vitest";
import { buildDocumentForm, buildSingleFileForm, DOCUMENT_EXTENSIONS, MAX_FILES, sourceTitleOf } from "./documents";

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

describe("buildSingleFileForm", () => {
  it("글자 칸과 file 칸 하나를 만든다", async () => {
    const form = buildSingleFileForm({ path: "/home/roby/이력서.docx", content: bytes }, DOCUMENT_EXTENSIONS, {
      currentVersion: "2",
    });
    expect(form.get("currentVersion")).toBe("2");
    const file = form.get("file") as File;
    expect(file.name).toBe("이력서.docx");
    expect(file.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  });

  it("ICS·EML은 허용한 곳에서만 받는다", () => {
    expect((buildSingleFileForm({ path: "/a/교육.ics", content: bytes }, ["ics"], {}).get("file") as File).type).toBe(
      "text/calendar",
    );
    expect(() => buildSingleFileForm({ path: "/a/교육.ics", content: bytes }, DOCUMENT_EXTENSIONS, {})).toThrow(
      "지원하지 않는 파일 형식입니다.",
    );
    expect(() => buildSingleFileForm({ path: "/a/run.exe", content: bytes }, ["exe"], {})).toThrow();
  });
});

describe("sourceTitleOf", () => {
  it("확장자를 뺀 파일 이름을 제목으로 쓴다", () => {
    expect(sourceTitleOf("/home/kim/직무교육 안내.eml")).toBe("직무교육 안내");
    expect(sourceTitleOf("/home/kim/.txt")).toBe(".txt");
    expect(sourceTitleOf(`/home/kim/${"가".repeat(400)}.pdf`)).toHaveLength(300);
  });
});
