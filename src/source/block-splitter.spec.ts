import { normalizeText, splitBlocks } from "./block-splitter.js";

describe("normalizeText", () => {
  it("줄바꿈·NFC·줄 끝 공백·빈 줄을 맞춘다", () => {
    expect(normalizeText("\ufeff  a \r\nb\t\r\r\n\n\n\u1100\u1161\n \n")).toBe("a\nb\n\n가");
  });

  it("줄 앞 들여쓰기는 남긴다", () => {
    expect(normalizeText("a\n  b")).toBe("a\n  b");
  });
});

describe("splitBlocks", () => {
  it("빈 줄로 나누고 B01부터 번호를 붙인다", () => {
    const text = Array.from({ length: 11 }, (_, i) => `문단 ${i + 1}`).join("\n\n");
    const blocks = splitBlocks(text);
    expect(blocks.map((b) => b.blockKey)).toEqual([
      "B01",
      "B02",
      "B03",
      "B04",
      "B05",
      "B06",
      "B07",
      "B08",
      "B09",
      "B10",
      "B11",
    ]);
    expect(blocks.map((b) => b.text).join("\n\n")).toBe(text);
  });

  it("수신자·서명 문단을 표시한다", () => {
    const roles = splitBlocks(
      "받는 사람: 김로비\n참조: 운영팀\n\n본문\n\nTo: a\n본문 섞임\n\n-- \n운영팀\n\n02-000-0000",
    ).map((b) => b.role);
    expect(roles).toEqual(["RECIPIENTS", "BODY", "BODY", "SIGNATURE", "SIGNATURE"]);
  });

  it("빈 본문은 블록이 없다", () => {
    expect(splitBlocks("")).toEqual([]);
  });
});
