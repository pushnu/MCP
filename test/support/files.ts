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

/** 글이 든 최소 PDF. 글은 Helvetica로 쓰므로 영문·숫자만 넣는다. */
export function pdfWithText(lines: string[]): Buffer {
  const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const content = `BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((l) => `(${escape(l)}) Tj T*`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** 문단마다 <w:p>로 감싼 DOCX */
export function docxWithParagraphs(paragraphs: string[]): Buffer {
  const body = paragraphs
    .map(
      (p) => `<w:p><w:r><w:t xml:space="preserve">${p.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`,
    )
    .join("");
  return zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`,
  });
}

/** 간단한 .eml. html이 있으면 HTML 메일, attachment가 있으면 multipart로 만든다. */
export function eml(options: { text?: string; html?: string; attachment?: { name: string; content: string } }): Buffer {
  const head =
    "From: =?UTF-8?B?" +
    Buffer.from("예시교육원").toString("base64") +
    "?= <edu@example.com>\r\n" +
    "To: roby@example.com\r\nSubject: notice\r\nMIME-Version: 1.0\r\n";
  const part = options.html
    ? `Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(options.html).toString("base64")}\r\n`
    : `Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(options.text ?? "").toString("base64")}\r\n`;
  if (!options.attachment) return Buffer.from(head + part);
  const a = options.attachment;
  return Buffer.from(
    head +
      'Content-Type: multipart/mixed; boundary="b1"\r\n\r\n--b1\r\n' +
      part +
      `--b1\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename="${a.name}"\r\n` +
      `Content-Transfer-Encoding: base64\r\n\r\n${Buffer.from(a.content).toString("base64")}\r\n--b1--\r\n`,
  );
}
