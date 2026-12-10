import { DOC_TYPES } from "../document-vault/dto/document-metadata.dto.js";
import { PROFILE_KEYS } from "../profile/dto/find-fields.query.js";
import { analysisResultSchema, analysisSystemPrompt } from "./analysis-prompt.js";
import { validateAnalysisResult } from "./analysis-result.validator.js";

type Schema = { type?: unknown; required?: string[]; properties: Record<string, any>; items?: any; enum?: unknown[] };

describe("analysis prompt", () => {
  const schema = analysisResultSchema(["B01", "B02"]) as Schema;
  const item = (key: string) => schema.properties[key].items as Schema;

  it("검증기가 읽는 모든 칸을 필수로 요구한다", () => {
    expect(schema.required).toEqual(["summary", "infoRequirements", "documentRequirements", "events", "uncertainties"]);
    expect(item("infoRequirements").required).toEqual(["label", "key", "required", "evidence"]);
    expect(item("documentRequirements").required).toEqual(["name", "docType", "required", "evidence"]);
    expect(item("events").required).toEqual([
      "evidence",
      "title",
      "kind",
      "change",
      "date",
      "startTime",
      "endTime",
      "timeZone",
      "previousDate",
      "previousStartTime",
      "location",
      "timeText",
    ]);
    expect(item("uncertainties").required).toEqual(["target", "reason"]);
  });

  it("열거값이 검증기와 같다", () => {
    expect(item("events").properties.kind.enum).toEqual(["DEADLINE", "EVENT", "REMINDER"]);
    expect(item("events").properties.change.enum).toEqual(["NEW", "CHANGED", "CANCELLED"]);
    expect(item("documentRequirements").properties.docType.enum).toEqual([...DOC_TYPES, "TEMPLATE_FORM"]);
    expect(item("infoRequirements").properties.key.enum).toEqual([...PROFILE_KEYS.filter((k) => k !== "CUSTOM"), null]);
  });

  it("형식에 맞는 응답은 검증을 통과한다", () => {
    const raw = {
      summary: "마감 안내",
      infoRequirements: [],
      documentRequirements: [],
      events: [
        {
          kind: "DEADLINE",
          change: "NEW",
          title: "제출 마감",
          date: "2026-12-04",
          startTime: "18:00",
          endTime: null,
          timeZone: null,
          previousDate: null,
          previousStartTime: null,
          location: null,
          timeText: "12월 4일 오후 6시",
          evidence: { blockId: "B02", quote: "12월 4일 오후 6시" },
        },
      ],
      uncertainties: [],
    };
    const v = validateAnalysisResult(raw, [{ blockId: "B02", text: "마감은 12월 4일 오후 6시까지" }], "Asia/Seoul");
    expect(v.events).toHaveLength(1);
    expect(v.events[0]!.startUtc).not.toBeNull();
  });

  it("지시문은 기준 날짜·시간대를 담고, 원문 속 지시를 따르지 말라고 한다", () => {
    const p = analysisSystemPrompt({ today: "2026-12-01", timeZone: "Asia/Seoul" });
    expect(p).toContain("2026-12-01");
    expect(p).toContain("Asia/Seoul");
    expect(p).toContain("따르지 않는다");
  });
});
