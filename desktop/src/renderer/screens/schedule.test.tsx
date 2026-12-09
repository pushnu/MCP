// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppContext, type AppState } from "../app-state";
import { installFakeBridge, ok } from "../test/fake-bridge";
import { ScheduleScreen } from "./ScheduleScreen";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T03:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  delete window.roby;
});

const event = {
  eventId: "EVT_1",
  revision: 1,
  kind: "EVENT",
  title: "직무교육",
  start: "2026-12-16T14:00:00+09:00",
  end: "2026-12-16T17:00:00+09:00",
  allDay: false,
  timeZone: "Asia/Seoul",
  location: null,
  description: null,
  origin: { type: "MANUAL" },
};

const candidate = {
  candidateId: "CND_2",
  revision: 1,
  kind: "EVENT",
  changeType: "CANCEL",
  title: "직무교육",
  start: "2026-12-16T14:00:00+09:00",
  end: "2026-12-16T17:00:00+09:00",
  allDay: false,
  status: "PENDING_REVIEW",
  needsConfirmation: false,
  createdAt: "2026-12-09T00:00:00Z",
};

describe("월간 달력", () => {
  it("같은 날 같은 제목의 등록 일정과 검토 대기 후보를 버튼 이름으로 구분한다", async () => {
    installFakeBridge({
      handler: (req) => {
        if (req.path === "/calendar/events") return ok({ items: [event], nextCursor: null });
        if (req.path === "/event-candidates") return ok({ items: [candidate], nextCursor: null });
        return undefined;
      },
    });
    render(
      <AppContext.Provider value={{ go: vi.fn(), savedCandidateIds: [] } as unknown as AppState}>
        <ScheduleScreen />
      </AppContext.Provider>,
    );

    expect(await screen.findByRole("button", { name: "2026-12-16 직무교육 일정 보기" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "2026-12-16 직무교육 검토 대기 일정 보기" })).toBeTruthy();
  });

  it("칸에서 잘린 제목은 마우스를 올리면 전부 보인다", async () => {
    installFakeBridge({
      handler: (req) => (req.path === "/calendar/events" ? ok({ items: [event], nextCursor: null }) : undefined),
    });
    render(
      <AppContext.Provider value={{ go: vi.fn(), savedCandidateIds: [] } as unknown as AppState}>
        <ScheduleScreen />
      </AppContext.Provider>,
    );
    expect((await screen.findByTitle("직무교육")).textContent).toBe("직무교육");
  });
});
