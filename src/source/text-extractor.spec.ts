import { deflateRawSync } from "node:zlib";
import { decodeEntities, detectSourceFileType, htmlToText, readZipEntry } from "./text-extractor.js";

describe("htmlToText", () => {
  it("스크립트·스타일·머리를 버리고 문단을 나눈다", () => {
    const html =
      "<HTML><Head><Title>t</Title></Head><body><Script>a()</SCRIPT><p>하나<br>둘</p><div>셋&amp;넷</div></body></HTML>";
    expect(htmlToText(html)).toBe("하나\n둘\n\n셋&넷\n\n");
  });

  it("닫히지 않은 script는 끝까지 버린다", () => {
    expect(htmlToText("앞<script>비밀".repeat(3))).toBe("앞");
  });

  it("이름이 비슷한 태그는 지우지 않는다", () => {
    expect(htmlToText("<styles>남음</styles>")).toBe("남음");
  });
});

describe("decodeEntities", () => {
  it("숫자·이름 참조를 풀고 잘못된 값은 버린다", () => {
    expect(decodeEntities("&#44608;&#xB85C;&nbsp;&lt;&unknown;&#xD800;")).toBe("김로 <&unknown;");
  });
});

describe("detectSourceFileType", () => {
  it("머리글로 시작하는 .eml만 받는다", () => {
    expect(detectSourceFileType(Buffer.from("From: a@example.com\r\n\r\nbody"), "a.eml")).toBe("eml");
    expect(detectSourceFileType(Buffer.from("hello"), "a.eml")).toBeNull();
    expect(detectSourceFileType(Buffer.from("From: a\0"), "a.eml")).toBeNull();
  });

  it("이미지는 받지 않는다", () => {
    expect(detectSourceFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "a.jpg")).toBeNull();
  });
});

describe("readZipEntry", () => {
  it("deflate로 압축한 항목을 푼다", () => {
    const data = deflateRawSync(Buffer.from("<w:p>김로비</w:p>"));
    const name = Buffer.from("word/document.xml");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(name.length, 28);
    const cdOffset = 30 + name.length + data.length;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(46 + name.length, 12);
    end.writeUInt32LE(cdOffset, 16);
    const zip = Buffer.concat([local, name, data, central, name, end]);
    expect(readZipEntry(zip, "word/document.xml")?.toString()).toBe("<w:p>김로비</w:p>");
    expect(readZipEntry(zip, "word/other.xml")).toBeNull();
  });
});
