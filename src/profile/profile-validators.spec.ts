import { validateFieldValue } from "./profile-validators.js";

describe("validateFieldValue", () => {
  it("PHONE", () => {
    for (const v of ["010-1234-5678", "01012345678", "02-123-4567", "051-510-1234"])
      expect(validateFieldValue("PHONE", v)).toBe(true);
    for (const v of ["12345", "010-1234-567a", "+82-10-1234-5678", "010 1234 5678", "1010-1234-5678"])
      expect(validateFieldValue("PHONE", v)).toBe(false);
  });

  it("EMAIL", () => {
    for (const v of ["roby@example.com", "kim.roby+1@mail.example.co.kr"])
      expect(validateFieldValue("EMAIL", v)).toBe(true);
    for (const v of [
      "roby.example.com",
      "roby@",
      "@example.com",
      "roby@example",
      "ro by@example.com",
      "roby@@example.com",
    ])
      expect(validateFieldValue("EMAIL", v)).toBe(false);
  });

  it("BIRTH_DATE", () => {
    expect(validateFieldValue("BIRTH_DATE", "2003-04-05")).toBe(true);
    expect(validateFieldValue("BIRTH_DATE", "2004-02-29")).toBe(true);
    for (const v of ["2003-02-30", "2003.04.05", "20030405", "2003-4-5"])
      expect(validateFieldValue("BIRTH_DATE", v)).toBe(false);
  });

  it("그 밖의 키는 형식을 보지 않는다", () => {
    expect(validateFieldValue("ADDRESS", "아무 값")).toBe(true);
    expect(validateFieldValue("CUSTOM", "@@")).toBe(true);
  });
});
