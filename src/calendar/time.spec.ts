import { addDays, isClockTime, isRealDate, isTimeZone, localDate, toZonedIso, zonedToUtc } from "./time.js";

describe("calendar time", () => {
  it("서울 시각을 UTC로 바꾸고 되돌린다", () => {
    const utc = zonedToUtc("2026-12-04", "18:00", "Asia/Seoul");
    expect(utc).toBe(Date.UTC(2026, 11, 4, 9) / 1000);
    expect(toZonedIso(utc, "Asia/Seoul")).toBe("2026-12-04T18:00:00+09:00");
  });

  it("일광 절약 시간을 반영한다", () => {
    expect(zonedToUtc("2026-07-01", "09:00", "America/New_York")).toBe(Date.UTC(2026, 6, 1, 13) / 1000);
    expect(zonedToUtc("2026-12-01", "09:00", "America/New_York")).toBe(Date.UTC(2026, 11, 1, 14) / 1000);
    expect(toZonedIso(Date.UTC(2026, 11, 1, 14) / 1000, "America/New_York")).toBe("2026-12-01T09:00:00-05:00");
  });

  it("날짜·시각·시간대 형식을 확인한다", () => {
    expect([isRealDate("2026-02-28"), isRealDate("2026-02-30"), isRealDate("2026-2-1")]).toEqual([true, false, false]);
    expect([isClockTime("23:59"), isClockTime("24:00"), isClockTime("9:00")]).toEqual([true, false, false]);
    expect([isTimeZone("Asia/Seoul"), isTimeZone("Mars/Base"), isTimeZone("")]).toEqual([true, false, false]);
  });

  it("현지 날짜와 날짜 더하기", () => {
    const utc = zonedToUtc("2026-12-01", "00:30", "Asia/Seoul");
    expect(localDate(utc, "Asia/Seoul")).toBe("2026-12-01");
    expect(localDate(utc, "UTC")).toBe("2026-11-30");
    expect([addDays("2026-12-31", 1), addDays("2026-03-01", -1), addDays("2028-02-28", 1)]).toEqual([
      "2027-01-01",
      "2026-02-28",
      "2028-02-29",
    ]);
  });
});
