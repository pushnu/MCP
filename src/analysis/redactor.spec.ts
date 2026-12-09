import { Redactor } from "./redactor.js";

const redact = (text: string, known: { key: "NAME" | "PHONE" | "SCHOOL" | "BANK_ACCOUNT"; value: string }[] = []) =>
  new Redactor().redact([{ blockId: "B01", text }], known);

describe("Redactor", () => {
  it("긴 보관함 값부터 바꾼다", () => {
    const r = redact("김로비로 김로비님", [
      { key: "NAME", value: "김로비" },
      { key: "BANK_ACCOUNT", value: "김로비로" },
    ]);
    expect(r.blocks[0]!.text).toBe("[계좌번호] [이름]님");
    expect(r.redactions).toEqual([
      { type: "NAME", count: 1 },
      { type: "ACCOUNT_NUMBER", count: 1 },
    ]);
  });

  it("명세의 종류에 없는 항목과 한 글자 값은 가리지 않는다", () => {
    expect(
      redact("부산대학교 김", [
        { key: "SCHOOL", value: "부산대학교" },
        { key: "NAME", value: "김" },
      ]).blocks[0]!.text,
    ).toBe("부산대학교 김");
  });

  it("날짜·시각·짧은 숫자는 가리지 않는다", () => {
    const text = "2026-12-04 18:00, 2026.12.05, 제 3회, 20261204, 1-2-3";
    expect(redact(text)).toEqual({ blocks: [{ blockId: "B01", text }], redactions: [] });
  });

  it("붙여 쓴 휴대전화·계좌번호도 가린다", () => {
    expect(redact("01012345678 / 1002345678901").blocks[0]!.text).toBe("[전화번호] / [계좌번호]");
  });
});
