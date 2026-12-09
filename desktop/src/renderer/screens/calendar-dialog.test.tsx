// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiRequest } from "../api/bridge";
import { AppContext, type AppState } from "../app-state";
import { installFakeBridge, ok, requestsTo } from "../test/fake-bridge";
import { CalendarItemDialog, type CalendarItem } from "./CalendarItemDialog";

afterEach(() => {
  delete window.roby;
});

const event = {
  eventId: "EVT_1",
  revision: 3,
  kind: "EVENT",
  title: "직무교육",
  start: "2026-12-15T14:00:00+09:00",
  end: "2026-12-15T17:00:00+09:00",
  allDay: false,
  timeZone: "Asia/Seoul",
  location: "본관 2층",
  description: null,
  origin: { type: "CANDIDATE", candidateId: "CND_0", sourceId: "SRC_1" },
};

const candidate = (patch: Record<string, unknown>) => ({
  candidateId: "CND_9",
  revision: 2,
  kind: "EVENT",
  changeType: "UPDATE",
  title: "직무교육",
  start: "2026-12-16T14:00:00+09:00",
  end: "2026-12-16T17:00:00+09:00",
  allDay: false,
  timeZone: "Asia/Seoul",
  location: "본관 2층",
  status: "PENDING_REVIEW",
  needsConfirmation: false,
  confirmationReasons: [],
  origin: { type: "ANALYSIS", sourceId: "SRC_2", analysisId: "ANL_2" },
  registeredEventId: null,
  lastCheck: null,
  createdAt: "2026-12-09T00:00:00Z",
  description: null,
  evidence: [],
  relatedEventId: "EVT_1",
  diff: [
    { field: "start", before: "2026-12-15T14:00:00+09:00", after: "2026-12-16T14:00:00+09:00" },
    { field: "end", before: "2026-12-15T17:00:00+09:00", after: "2026-12-16T17:00:00+09:00" },
  ],
  ...patch,
});

const approval = {
  approvalId: "APR_1",
  status: "PENDING",
  actionType: "CALENDAR_UPDATE",
  purpose: "",
  summary: {
    usedFields: [],
    resources: ["일정 '직무교육' v3"],
    output: "로컬 캘린더",
    externalTransfer: "없음",
    calendarChanges: [],
  },
  scopeHash: "sha256:x",
  expiresAt: "2026-12-09T01:00:00Z",
};

function bridge(extra?: (req: ApiRequest) => ReturnType<typeof ok> | undefined) {
  return installFakeBridge({
    handler: (req) => {
      const custom = extra?.(req);
      if (custom !== undefined) return custom;
      if (req.path === "/approvals") return ok(approval);
      if (req.path === "/approvals/APR_1/decision") return ok({ approvalId: "APR_1", status: "APPROVED" });
      if (req.path === "/calendar/events" && req.method === "GET")
        return ok({ items: [event], calendarRevision: 1, nextCursor: null });
      if (req.path === "/calendar/events/EVT_1") return ok({ eventId: "EVT_1", revision: 4, changedFields: [] });
      return undefined;
    },
  });
}

function open(item: CalendarItem) {
  const onChanged = vi.fn();
  render(
    <AppContext.Provider value={{ go: vi.fn() } as unknown as AppState}>
      <CalendarItemDialog item={item} onClose={vi.fn()} onChanged={onChanged} />
    </AppContext.Provider>,
  );
  return onChanged;
}

const approvalBody = (request: ReturnType<typeof bridge>["request"]) => requestsTo(request, "/approvals")[0]?.body;

describe("등록된 일정", () => {
  it("직접 삭제는 일정을 만든 후보를 취소 안내로 보내지 않는다", async () => {
    const { request } = bridge();
    const onChanged = open({ type: "event", event: event as never });
    await userEvent.click(screen.getByRole("button", { name: "일정 삭제" }));
    await userEvent.click(await screen.findByRole("button", { name: "승인하고 삭제" }));
    expect(await screen.findByText("일정을 삭제했어요.")).toBeTruthy();
    expect(approvalBody(request)).toEqual({
      actionType: "CALENDAR_DELETE",
      purpose: "등록된 일정을 로컬 캘린더에서 삭제",
      target: { eventId: "EVT_1", eventRevision: 3 },
    });
    expect(requestsTo(request, "/calendar/events/EVT_1")[0]).toMatchObject({ method: "DELETE" });
    expect(onChanged).toHaveBeenCalled();
  });

  it("직접 고치면 바꿀 값을 승인에 담고 승인 뒤 H-03을 부른다", async () => {
    const { request } = bridge();
    const onChanged = open({ type: "event", event: event as never });
    await userEvent.click(screen.getByRole("button", { name: "일정 수정" }));
    const title = screen.getByLabelText("일정 제목");
    await userEvent.clear(title);
    await userEvent.type(title, "직무교육 (2회차)");
    await userEvent.click(screen.getByRole("checkbox", { name: "다른 일정과 겹쳐도 바꿀게요" }));
    await userEvent.click(screen.getByRole("button", { name: "바꾸기 요청" }));
    await userEvent.click(await screen.findByRole("button", { name: "승인하고 바꾸기" }));

    expect(await screen.findByText("일정을 바꿨어요.")).toBeTruthy();
    expect(approvalBody(request)).toEqual({
      actionType: "CALENDAR_UPDATE",
      purpose: "등록된 일정을 직접 수정",
      target: {
        eventId: "EVT_1",
        eventRevision: 3,
        changes: {
          title: "직무교육 (2회차)",
          location: "본관 2층",
          timeZone: "Asia/Seoul",
          allDay: false,
          start: "2026-12-15T14:00:00+09:00",
          end: "2026-12-15T17:00:00+09:00",
        },
        allowConflict: true,
      },
    });
    const patch = requestsTo(request, "/calendar/events/EVT_1")[0];
    expect(patch?.method).toBe("PATCH");
    expect(patch?.body).toMatchObject({ approvalId: "APR_1" });
    expect(onChanged).toHaveBeenCalled();
  });

  it("제목을 지우면 승인을 요청하지 않는다", async () => {
    const { request } = bridge();
    open({ type: "event", event: event as never });
    await userEvent.click(screen.getByRole("button", { name: "일정 수정" }));
    await userEvent.clear(screen.getByLabelText("일정 제목"));
    await userEvent.click(screen.getByRole("button", { name: "바꾸기 요청" }));
    expect(screen.getByText("일정 제목을 입력해 주세요.")).toBeTruthy();
    expect(requestsTo(request, "/approvals")).toHaveLength(0);
  });
});

describe("변경·취소 안내 후보", () => {
  it("변경 후보는 전후를 보여 주고, 대상 일정의 지금 버전으로 승인받아 반영한다", async () => {
    const { request } = bridge((req) => (req.path === "/event-candidates/CND_9" ? ok(candidate({})) : undefined));
    const onChanged = open({ type: "candidate", candidateId: "CND_9" });
    const diff = await screen.findByLabelText("바뀌는 내용");
    expect(within(diff).getByText("시작")).toBeTruthy();
    expect(screen.getByText("변경 안내 · 검토 대기")).toBeTruthy();
    expect(requestsTo(request, "/event-candidates/checks")).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "변경 반영" }));
    await userEvent.click(await screen.findByRole("button", { name: "승인하고 바꾸기" }));
    expect(await screen.findByText("일정을 바꿨어요.")).toBeTruthy();
    expect(approvalBody(request)).toEqual({
      actionType: "CALENDAR_UPDATE",
      purpose: "변경 안내에 따라 등록된 일정 변경",
      analysisId: "ANL_2",
      target: {
        eventId: "EVT_1",
        eventRevision: 3,
        fromCandidateId: "CND_9",
        candidateRevision: 2,
        allowConflict: false,
      },
    });
    const list = requestsTo(request, "/calendar/events").find((r) => r.method === "GET");
    expect(list?.query).toMatchObject({ start: "2026-12-13T05:00:00.000Z", end: "2026-12-17T05:00:00.000Z" });
    expect(requestsTo(request, "/calendar/events/EVT_1")[0]?.method).toBe("PATCH");
    expect(onChanged).toHaveBeenCalled();
  });

  it("취소 후보는 대상 일정을 지운다", async () => {
    const { request } = bridge((req) =>
      req.path === "/event-candidates/CND_9"
        ? ok(candidate({ changeType: "CANCEL", diff: null, start: "2026-12-15T14:00:00+09:00" }))
        : undefined,
    );
    open({ type: "candidate", candidateId: "CND_9" });
    await userEvent.click(await screen.findByRole("button", { name: "일정 취소 반영" }));
    await userEvent.click(await screen.findByRole("button", { name: "승인하고 삭제" }));
    expect(await screen.findByText("일정을 삭제했어요.")).toBeTruthy();
    expect(approvalBody(request)).toMatchObject({
      actionType: "CALENDAR_DELETE",
      target: { eventId: "EVT_1", eventRevision: 3, fromCandidateId: "CND_9", candidateRevision: 2 },
    });
    expect(requestsTo(request, "/calendar/events/EVT_1")[0]?.method).toBe("DELETE");
  });

  it("대상 일정을 찾지 못하면 승인을 요청하지 않는다", async () => {
    const { request } = bridge((req) => {
      if (req.path === "/event-candidates/CND_9") return ok(candidate({}));
      if (req.path === "/calendar/events") return ok({ items: [], calendarRevision: 1, nextCursor: null });
      return undefined;
    });
    open({ type: "candidate", candidateId: "CND_9" });
    await userEvent.click(await screen.findByRole("button", { name: "변경 반영" }));
    expect(await screen.findByText("대상 일정을 찾지 못했어요. 이미 지운 일정일 수 있어요.")).toBeTruthy();
    expect(requestsTo(request, "/calendar/events").filter((r) => r.method === "GET")).toHaveLength(2);
    expect(requestsTo(request, "/approvals")).toHaveLength(0);
  });
});
