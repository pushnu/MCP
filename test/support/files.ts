import { crc32 } from "node:zlib";

/** 시험용 가짜 파일 바이트. 내용은 가상 인물 김로비의 것으로만 채운다. */
export const sampleFiles = {
  pdf: (text = "roby resume") => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`),
  png: (seed = "roby photo") =>
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(seed)]),
  jpg: (seed = "roby id") => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(seed)]),
  bmp: () => Buffer.concat([Buffer.from("BM"), Buffer.alloc(30, 1)]),
  txt: (text = "김로비 과제 메모") => Buffer.from(text, "utf8"),
  /** word/document.xml이 든 최소 DOCX(압축 없는 ZIP) */
  docx: (text = "김로비 과제") =>
    zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": `<w:document>${text}</w:document>` }),
  /** DOCX가 아닌 ZIP */
  zipOnly: () => zip({ "readme.txt": "not a docx" }),
};

/** 압축하지 않는(stored) ZIP 파일을 만든다. */
export function zip(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name, "utf8");
    const data = Buffer.from(text, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
