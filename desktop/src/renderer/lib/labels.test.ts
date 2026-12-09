import { describe, expect, it } from "vitest";
import { actionLabel, reasonLabel, resultLabel, verdictLabel } from "./labels";

describe("labels", () => {
  it("알려진 코드는 화면 문구로, 모르는 코드는 그대로 보여준다", () => {
    expect(actionLabel("EVENT_CREATED")).toBe("일정 등록");
    expect(actionLabel("SOMETHING_NEW")).toBe("SOMETHING_NEW");
    expect(reasonLabel("TIME_MISSING")).toBe("시간이 적혀 있지 않아요");
    expect(reasonLabel("UNKNOWN")).toBe("UNKNOWN");
    expect(verdictLabel("CONFLICT")).toBe("다른 일정과 시간이 겹쳐요.");
  });

  it("처리 결과를 완료·실패·차단으로 보여준다", () => {
    expect(resultLabel("SUCCEEDED")).toBe("완료");
    expect(resultLabel("FAILED")).toBe("실패");
    expect(resultLabel("BLOCKED")).toBe("차단");
  });
});
