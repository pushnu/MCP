import { describe, expect, it } from "vitest";
import {
  candidatePatch,
  EMPTY_FORM,
  formatSchedule,
  formatSize,
  formatStamp,
  formFromCandidate,
  kstDateKey,
  monthGrid,
  monthRange,
  scheduleBody,
  type ScheduleForm,
} from "./time";

const form = (patch: Partial<ScheduleForm>): ScheduleForm => ({
  ...EMPTY_FORM,
  title: "직무교육",
  year: 2026,
  month: 12,
  day: 31,
  ...patch,
});

describe("한국 시간 변환", () => {
  it("UTC 시각을 한국 날짜로 바꾼다", () => {
    expect(kstDateKey("2026-12-08T15:30:00Z")).toBe("2026-12-09");
    expect(kstDateKey("2026-12-09")).toBe("2026-12-09");
  });

  it("앱 표기 형식으로 보여준다", () => {
    expect(formatStamp("2026-11-29T12:53:00Z")).toBe("2026. 11. 29. 오후 9:53");
    expect(formatStamp("2026-11-28T15:05:00Z")).toBe("2026. 11. 29. 오전 12:05");
    expect(formatSize(432 * 1024)).toBe("432 KB");
    expect(formatSchedule("2026-12-05", "2026-12-06", true)).toBe("2026-12-05 · 시간 미정");
    expect(formatSchedule("2026-12-07T14:00:00+09:00", "2026-12-07T15:00:00+09:00", false)).toBe(
      "2026-12-07 · 14:00–15:00",
    );
    expect(formatSchedule(null, null, false)).toBe("날짜 미정");
  });
});

describe("candidatePatch", () => {
  it("시간이 없으면 종일 일정으로 다음 날까지 보낸다", () => {
    expect(candidatePatch(form({}), 3)).toEqual({
      ok: true,
      body: {
        revision: 3,
        title: "직무교육",
        location: "",
        timeZone: "Asia/Seoul",
        allDay: true,
        start: "2026-12-31",
        end: "2027-01-01",
      },
    });
  });

  it("시간이 있으면 +09:00 시각으로 보낸다", () => {
    const res = candidatePatch(
      form({
        startAmPm: "PM",
        startHour: 12,
        startMinute: 0,
        endAmPm: "PM",
        endHour: 2,
        endMinute: 30,
        location: " 본관 ",
      }),
      1,
    );
    expect(res).toEqual({
      ok: true,
      body: expect.objectContaining({
        allDay: false,
        start: "2026-12-31T12:00:00+09:00",
        end: "2026-12-31T14:30:00+09:00",
        location: "본관",
      }),
    });
  });

  it("오전 12시는 0시다", () => {
    const res = candidatePatch(form({ startAmPm: "AM", startHour: 12, startMinute: 5 }), 1);
    expect(res.ok && res.body.start).toBe("2026-12-31T00:05:00+09:00");
  });

  it("종료를 고르지 않은 일정은 1시간 뒤에 끝나고, 날짜를 넘기면 다음 날이 된다", () => {
    const res = scheduleBody(form({ startAmPm: "PM", startHour: 11, startMinute: 30 }));
    expect(res.ok && [res.body.start, res.body.end]).toEqual([
      "2026-12-31T23:30:00+09:00",
      "2027-01-01T00:30:00+09:00",
    ]);
  });

  it("마감과 알림은 종료 없이 보낸다", () => {
    const res = candidatePatch(form({ startAmPm: "PM", startHour: 6, startMinute: 0 }), 3, "DEADLINE");
    expect(res).toEqual({
      ok: true,
      body: expect.objectContaining({ revision: 3, start: "2026-12-31T18:00:00+09:00", end: null }),
    });
  });

  it("시작 시간이 없으면 종일 일정이고 끝은 다음 날이다", () => {
    const res = scheduleBody(form({}));
    expect(res).toEqual({
      ok: true,
      body: {
        title: "직무교육",
        location: "",
        timeZone: "Asia/Seoul",
        allDay: true,
        start: "2026-12-31",
        end: "2027-01-01",
      },
    });
  });

  it.each([
    [{ title: "  " }, "일정 제목을 입력해 주세요."],
    [{ day: null }, "날짜를 골라 주세요."],
    [{ month: 2, day: 30 }, "날짜를 골라 주세요."],
    [{ startHour: 9 }, "시작 시간을 오전/오후·시·분 모두 골라 주세요."],
    [{ startAmPm: "AM", startHour: 9, startMinute: 0, endHour: 10 }, "종료 시간을 오전/오후·시·분 모두 골라 주세요."],
    [
      { startAmPm: "PM", startHour: 3, startMinute: 0, endAmPm: "PM", endHour: 3, endMinute: 0 },
      "종료 시간은 시작 시간보다 늦어야 해요.",
    ],
  ] as [Partial<ScheduleForm>, string][])("입력이 모자라면 알려준다 (%#)", (patch, message) => {
    expect(candidatePatch(form(patch), 1)).toEqual({ ok: false, message });
  });

  it("후보 값으로 채운 칸을 다시 보내면 같은 시각이 된다", () => {
    const filled = formFromCandidate({
      title: "직무교육",
      start: "2026-12-07T05:00:00Z",
      end: "2026-12-07T06:00:00Z",
      allDay: false,
      location: null,
    });
    expect(filled).toMatchObject({ year: 2026, month: 12, day: 7, startAmPm: "PM", startHour: 2, endHour: 3 });
    const res = candidatePatch(filled, 1);
    expect(res.ok && [res.body.start, res.body.end]).toEqual([
      "2026-12-07T14:00:00+09:00",
      "2026-12-07T15:00:00+09:00",
    ]);
  });
});

describe("monthGrid", () => {
  it("2026년 12월은 일요일 11월 29일부터 5주다", () => {
    const weeks = monthGrid(2026, 12);
    expect(weeks).toHaveLength(5);
    expect(weeks[0]?.[0]).toEqual({ key: "2026-11-29", day: 29, inMonth: false });
    expect(weeks[4]?.[6]).toEqual({ key: "2027-01-02", day: 2, inMonth: false });
  });

  it("2월이 일요일에 시작해 28일이면 4주다", () => {
    expect(monthGrid(2026, 2)).toHaveLength(4);
  });

  it("달 범위는 한국 시간 기준이고 12월 다음은 이듬해 1월이다", () => {
    expect(monthRange(2026, 12)).toEqual({ start: "2026-12-01T00:00:00+09:00", end: "2027-01-01T00:00:00+09:00" });
  });
});
