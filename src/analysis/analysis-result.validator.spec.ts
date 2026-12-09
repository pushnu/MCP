import { AnalysisResultInvalid, validateAnalysisResult } from "./analysis-result.validator.js";

const sent = [
  { blockId: "B01", text: "제출 마감: 2026년 12월 4일(금) 오후 6시" },
  { blockId: "B02", text: "행사: 12월 5일 밤 10시~새벽 1시" },
];
const event = (extra: object = {}) => ({
  kind: "EVENT",
  change: "NEW",
  title: "행사",
  date: "2026-12-05",
  startTime: "22:00",
  endTime: "01:00",
  timeZone: null,
  previousDate: null,
  previousStartTime: null,
  location: null,
  timeText: "12월 5일 밤 10시~새벽 1시",
  evidence: { blockId: "B02", quote: "12월 5일 밤 10시" },
  ...extra,
});
const result = (events: object[]) => ({
  summary: null,
  infoRequirements: [],
  documentRequirements: [],
  events,
  uncertainties: [],
});

describe("validateAnalysisResult", () => {
  it("끝이 시작보다 이르면 다음 날로 본다", () => {
    const [e] = validateAnalysisResult(result([event()]), sent, "Asia/Seoul").events;
    expect(e!.endUtc! - e!.startUtc!).toBe(3 * 3600);
  });

  it("EVENT에 끝 시각이 없으면 1시간, DEADLINE은 60초", () => {
    const { events } = validateAnalysisResult(
      result([event({ endTime: null }), event({ kind: "DEADLINE", endTime: "23:00" })]),
      sent,
      "Asia/Seoul",
    );
    expect(events.map((e) => e.endUtc! - e.startUtc!)).toEqual([3600, 60]);
  });

  it("알 수 없는 시간대는 요청 시간대를 쓰고 TIMEZONE_UNCLEAR", () => {
    const [e] = validateAnalysisResult(result([event({ timeZone: "KST" })]), sent, "Asia/Seoul").events;
    expect(e).toMatchObject({ timeZone: "Asia/Seoul", reasons: ["TIMEZONE_UNCLEAR"] });
  });

  it("시각 형식이 틀리면 TIME_MISSING이고 원문 시각이 블록에 없으면 설명을 만들지 않는다", () => {
    const [e] = validateAnalysisResult(
      result([event({ startTime: "오후 10시", timeText: "지어낸 시각" })]),
      sent,
      "Asia/Seoul",
    ).events;
    expect(e).toMatchObject({ startUtc: null, reasons: ["TIME_MISSING"], description: null });
  });

  it("빠진 배열·빈 문자열·틀린 열거값은 응답 오류", () => {
    for (const raw of [
      { ...result([]), uncertainties: undefined },
      result([event({ title: "" })]),
      result([event({ change: "MOVED" })]),
      result([event({ evidence: { blockId: "B01" } })]),
      {
        ...result([]),
        infoRequirements: [{ key: "SSN", label: "x", required: true, evidence: { blockId: "B01", quote: "제출" } }],
      },
    ])
      expect(() => validateAnalysisResult(raw, sent, "Asia/Seoul")).toThrow(AnalysisResultInvalid);
  });
});
