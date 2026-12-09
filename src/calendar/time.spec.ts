import {
  addDays,
  isClockTime,
  isRealDate,
  isTimeZone,
  localDate,
  parseZonedIso,
  toDbTime,
  type TimeInput,
  toZonedIso,
  zonedToUtc,
} from "./time.js";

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

  describe("parseZonedIso", () => {
    it("오프셋이 시간대와 맞으면 UTC 초", () => {
      expect(parseZonedIso("2026-12-05T14:00:00+09:00", "Asia/Seoul")).toBe(Date.UTC(2026, 11, 5, 5) / 1000);
      expect(parseZonedIso("2026-12-05T05:00Z", "UTC")).toBe(Date.UTC(2026, 11, 5, 5) / 1000);
    });

    it.each([
      ["오프셋 불일치", "2026-12-05T14:00:00+08:00", "Asia/Seoul"],
      ["오프셋 없음", "2026-12-05T14:00:00", "Asia/Seoul"],
      ["없는 날짜", "2026-02-30T14:00:00+09:00", "Asia/Seoul"],
      ["서머타임으로 없는 시각", "2026-03-08T02:30:00-05:00", "America/New_York"],
      ["24시", "2026-12-05T24:00:00+09:00", "Asia/Seoul"],
    ])("%s는 null", (_name, s, tz) => {
      expect(parseZonedIso(s, tz)).toBeNull();
    });

    it("서머타임 경계 양쪽을 바르게 읽는다", () => {
      expect(parseZonedIso("2026-03-08T01:30:00-05:00", "America/New_York")).toBe(Date.UTC(2026, 2, 8, 6, 30) / 1000);
      expect(parseZonedIso("2026-03-08T03:30:00-04:00", "America/New_York")).toBe(Date.UTC(2026, 2, 8, 7, 30) / 1000);
    });
  });

  describe("toDbTime", () => {
    const tz = "Asia/Seoul";

    it("EVENT는 start·end를 그대로 저장한다", () => {
      expect(
        toDbTime({
          kind: "EVENT",
          allDay: false,
          start: "2026-12-05T14:00:00+09:00",
          end: "2026-12-05T17:00:00+09:00",
          timeZone: tz,
        }),
      ).toEqual({
        startUtc: Date.UTC(2026, 11, 5, 5) / 1000,
        endUtc: Date.UTC(2026, 11, 5, 8) / 1000,
        timeZone: tz,
        allDayStartOn: null,
        allDayEndOn: null,
      });
    });

    it("DEADLINE은 end를 무시하고 1분으로 저장한다", () => {
      const t = toDbTime({
        kind: "DEADLINE",
        allDay: false,
        start: "2026-12-05T14:00:00+09:00",
        end: "x",
        timeZone: tz,
      });
      expect(t.endUtc! - t.startUtc!).toBe(60);
    });

    it("종일은 그 시간대 자정을 경계로 저장하고, 한 점이면 하루다", () => {
      expect(toDbTime({ kind: "REMINDER", allDay: true, start: "2026-12-05", end: null, timeZone: tz })).toEqual({
        startUtc: Date.UTC(2026, 11, 4, 15) / 1000,
        endUtc: Date.UTC(2026, 11, 5, 15) / 1000,
        timeZone: tz,
        allDayStartOn: "2026-12-05",
        allDayEndOn: "2026-12-06",
      });
    });

    it("start가 null이면 모두 null", () => {
      expect(toDbTime({ kind: "EVENT", allDay: false, start: null, end: null, timeZone: tz })).toEqual({
        startUtc: null,
        endUtc: null,
        timeZone: null,
        allDayStartOn: null,
        allDayEndOn: null,
      });
    });

    it.each([
      ["end <= start", { start: "2026-12-05T14:00:00+09:00", end: "2026-12-05T14:00:00+09:00" }],
      ["EVENT인데 end 없음", { start: "2026-12-05T14:00:00+09:00", end: null }],
      ["시간대 없음", { start: "2026-12-05T14:00:00+09:00", end: "2026-12-05T15:00:00+09:00", timeZone: null }],
      ["종일인데 시각", { allDay: true, start: "2026-12-05T00:00:00+09:00", end: "2026-12-06T00:00:00+09:00" }],
      ["종일 end = start", { allDay: true, start: "2026-12-05", end: "2026-12-05" }],
      ["start 없이 end", { start: null, end: "2026-12-05T14:00:00+09:00" }],
    ])("%s는 400", (_name, patch: Partial<TimeInput>) => {
      const base: TimeInput = { kind: "EVENT", allDay: false, start: null, end: null, timeZone: tz };
      expect(() => toDbTime({ ...base, ...patch })).toThrow(expect.objectContaining({ status: 400 }));
    });
  });
});
