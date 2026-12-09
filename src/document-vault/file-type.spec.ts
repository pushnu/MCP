import { cleanFileName, detectFileType, zipEntryNames } from "./file-type.js";

const pdf = Buffer.from("%PDF-1.4\n%%EOF");
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);

/** 이름만 든 최소 ZIP */
function zip(names: string[]): Buffer {
  const parts: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const name of names) {
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(n.length, 26);
    parts.push(local, n);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, n);
    offset += 30 + n.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

describe("detectFileType", () => {
  it("확장자와 내용이 맞으면 형식을 돌려준다", () => {
    expect(detectFileType(pdf, "a.PDF")).toBe("pdf");
    expect(detectFileType(jpg, "a.jpeg")).toBe("jpg");
    expect(detectFileType(jpg, "a.jpg")).toBe("jpg");
    expect(detectFileType(png, "a.png")).toBe("png");
    expect(detectFileType(zip(["word/document.xml"]), "a.docx")).toBe("docx");
    expect(detectFileType(Buffer.from("김로비 메모"), "a.txt")).toBe("txt");
  });

  it("확장자와 내용이 다르거나 지원하지 않으면 null", () => {
    expect(detectFileType(png, "a.pdf")).toBeNull();
    expect(detectFileType(pdf, "a.png")).toBeNull();
    expect(detectFileType(zip(["readme.txt"]), "a.docx")).toBeNull();
    expect(detectFileType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1]), "a.docx")).toBeNull();
    expect(detectFileType(Buffer.from([0, 1, 2]), "a.txt")).toBeNull();
    expect(detectFileType(Buffer.from([0xc3, 0x28]), "a.txt")).toBeNull();
    expect(detectFileType(Buffer.from("BM...."), "a.bmp")).toBeNull();
    expect(detectFileType(pdf, "noext")).toBeNull();
    expect(detectFileType(Buffer.alloc(0), "a.txt")).toBeNull();
  });
});

describe("zipEntryNames", () => {
  it("중앙 디렉터리의 이름을 읽는다", () => {
    expect(zipEntryNames(zip(["[Content_Types].xml", "word/document.xml"]))).toEqual([
      "[Content_Types].xml",
      "word/document.xml",
    ]);
  });

  it("ZIP이 아니거나 깨졌으면 null", () => {
    expect(zipEntryNames(pdf)).toBeNull();
    const broken = zip(["word/document.xml"]);
    // 중앙 디렉터리는 로컬 헤더(30) + 이름(17) 뒤에서 시작한다.
    broken.writeUInt32LE(0, 30 + "word/document.xml".length);
    expect(zipEntryNames(broken)).toBeNull();
  });
});

describe("cleanFileName", () => {
  it("latin1로 깨진 UTF-8 이름을 복원한다", () => {
    expect(cleanFileName(Buffer.from("김로비_이력서.pdf").toString("latin1"))).toBe("김로비_이력서.pdf");
  });

  it("이미 올바른 이름과 latin1 이름은 그대로 둔다", () => {
    expect(cleanFileName("김로비.pdf")).toBe("김로비.pdf");
    expect(cleanFileName("café.pdf")).toBe("café.pdf");
  });

  it("경로와 쓸 수 없는 문자를 지운다", () => {
    expect(cleanFileName("..\\..\\windows\\a.png")).toBe("a.png");
    expect(cleanFileName("/etc/passwd")).toBe("passwd");
    expect(cleanFileName('a<b>c:"d|e?f*.txt')).toBe("abcdef.txt");
    expect(cleanFileName("..")).toBe("file");
    expect(cleanFileName("C:\\")).toBe("file");
  });
});
