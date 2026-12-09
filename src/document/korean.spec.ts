import { withJosa } from "./korean.js";

describe("withJosa", () => {
  it("받침에 따라 조사를 고른다", () => {
    expect(withJosa("사전 과제 파일", "이/가")).toBe("사전 과제 파일이");
    expect(withJosa("이메일", "을/를")).toBe("이메일을");
    expect(withJosa("연락처", "을/를")).toBe("연락처를");
    expect(withJosa("신분증 사본", "이/가")).toBe("신분증 사본이");
    expect(withJosa("사진", "이/가")).toBe("사진이");
    expect(withJosa("이력서", "이/가")).toBe("이력서가");
    expect(withJosa("PDF", "을/를")).toBe("PDF을");
  });
});
