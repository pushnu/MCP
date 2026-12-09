import { PROFILE_KEYS } from "./dto/find-fields.query.js";
import { maskValue } from "./mask.js";

describe("maskValue", () => {
  it("명세 예시와 같다", () => {
    expect(maskValue("NAME", "김로비")).toBe("김*비");
    expect(maskValue("PHONE", "010-1234-5678")).toBe("010-****-5678");
    expect(maskValue("EMAIL", "roby@example.com")).toBe("ro**@example.com");
  });

  it("이름은 첫·끝 글자만 남긴다", () => {
    expect(maskValue("NAME", "남궁로비")).toBe("남**비");
    expect(maskValue("NAME", "Kim Roby")).toBe("K******y");
  });

  it("전화는 가운데를 가린다", () => {
    expect(maskValue("PHONE", "02-123-4567")).toBe("02-***-4567");
    expect(maskValue("PHONE", "01012345678")).toBe("010****5678");
    expect(maskValue("PHONE", "1234567")).toBe("1******");
  });

  it("이메일은 앞 두 글자만 남긴다", () => {
    expect(maskValue("EMAIL", "ab@example.com")).toBe("**@example.com");
    expect(maskValue("EMAIL", "abc@example.com")).toBe("ab*@example.com");
    expect(maskValue("EMAIL", "no-at-sign")).toBe("n*********");
  });

  it("계좌번호는 끝 네 자리만 남긴다", () => {
    expect(maskValue("BANK_ACCOUNT", "123-456-789012")).toBe("***-***-**9012");
    expect(maskValue("BANK_ACCOUNT", "1234567890")).toBe("******7890");
    expect(maskValue("BANK_ACCOUNT", "1234")).toBe("****");
    expect(maskValue("BANK_ACCOUNT", "12-34")).toBe("**-**");
  });

  it("나머지는 첫 글자만 남긴다", () => {
    expect(maskValue("ADDRESS", "부산광역시")).toBe("부****");
    expect(maskValue("CUSTOM", "토익 900")).toBe("토*****");
  });

  it("두 글자 이하는 모든 키에서 전부 가린다", () => {
    for (const key of PROFILE_KEYS) {
      expect(maskValue(key, "가")).toBe("*");
      expect(maskValue(key, "AB")).toBe("**");
      expect(maskValue(key, "😀😀")).toBe("**");
    }
  });

  it("어떤 키와 길이에서도 원문 전체가 그대로 나오지 않는다", () => {
    const samples = [
      "가",
      "가나",
      "가나다",
      "abcd",
      "a@b",
      "ab@c.d",
      "1-2-3",
      "12-34-5678",
      "010-1234-5678",
      "x".repeat(40),
    ];
    for (const key of PROFILE_KEYS) for (const value of samples) expect(maskValue(key, value)).not.toBe(value);
  });
});
