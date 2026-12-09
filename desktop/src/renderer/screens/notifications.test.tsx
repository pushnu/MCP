// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { ApiRequest } from "../api/bridge";
import { App } from "../App";
import { fail, installFakeBridge, ok, requestsTo } from "../test/fake-bridge";
import { targetRoute } from "./NotificationsScreen";

afterEach(() => {
  delete window.roby;
});

const notification = (patch: Record<string, unknown> = {}) => ({
  notificationId: "ntf_1",
  type: "MISSING_ATTACHMENT",
  title: "첨부할 사전 과제 파일이 보관함에 없습니다",
  message: "제출 마감 전에 사전 과제 파일을 등록해 주세요.",
  target: { type: "DOCUMENT_UPLOAD", id: "ASSIGNMENT", analysisId: "ANL_1" },
  dueAt: null,
  status: "UNREAD",
  createdAt: "2026-12-09T03:00:00Z",
  ...patch,
});

function bridgeWith(unread: number, extra?: (req: ApiRequest) => ReturnType<typeof ok> | undefined) {
  return installFakeBridge({
    handler: (req) => {
      const custom = extra?.(req);
      if (custom !== undefined) return custom;
      if (req.path === "/notifications") {
        const items =
          req.query?.status === "UNREAD"
            ? [notification()]
            : [
                notification(),
                notification({
                  notificationId: "ntf_2",
                  title: "일정이 겹칩니다",
                  type: "CALENDAR_CONFLICT",
                  target: { type: "EVENT", id: "evt_1", analysisId: null },
                  status: "READ",
                }),
              ];
        return ok({ items, unreadCount: unread, nextCursor: null });
      }
      if (req.path === "/notifications/ntf_1")
        return ok({
          notificationId: "ntf_1",
          status: (req.body as { status: string }).status,
          readAt: null,
          unreadCount: 0,
        });
      return undefined;
    },
  });
}

async function openNotifications() {
  render(<App />);
  await screen.findByRole("heading", { name: "Gmail" });
  await userEvent.click(screen.getByRole("button", { name: /^알림/ }));
  return screen.findByRole("region", { name: "알림 목록" });
}

describe("알림 (I-01·I-02)", () => {
  it("사이드바에 읽지 않은 알림 수를 보여준다", async () => {
    const { request } = bridgeWith(3);
    render(<App />);
    expect(await screen.findByLabelText("읽지 않은 알림 3개")).toBeTruthy();
    expect(requestsTo(request, "/notifications")[0]?.query).toMatchObject({ status: "UNREAD", limit: 1 });
  });

  it("목록을 보여주고 읽음으로 바꾸면 수를 줄인다", async () => {
    const { request } = bridgeWith(1);
    const list = await openNotifications();
    expect(within(list).getByText("첨부할 사전 과제 파일이 보관함에 없습니다")).toBeTruthy();
    expect(within(list).getByText(/일정 겹침/)).toBeTruthy();
    await userEvent.click(
      within(list).getByRole("button", { name: "첨부할 사전 과제 파일이 보관함에 없습니다 읽음으로 표시" }),
    );
    expect(requestsTo(request, "/notifications/ntf_1")[0]).toMatchObject({ method: "PATCH", body: { status: "READ" } });
    expect(screen.queryByLabelText(/읽지 않은 알림/)).toBeNull();
    expect(
      within(list).getByRole("button", { name: "첨부할 사전 과제 파일이 보관함에 없습니다 안 읽음으로 표시" }),
    ).toBeTruthy();
  });

  it("안 읽음 필터는 status=UNREAD로 다시 받는다", async () => {
    const { request } = bridgeWith(1);
    const list = await openNotifications();
    await userEvent.click(within(list).getByRole("button", { name: "안 읽음" }));
    expect(await within(list).findByText("안 읽음", { selector: "[aria-current]" })).toBeTruthy();
    expect(requestsTo(request, "/notifications").at(-1)?.query).toMatchObject({ status: "UNREAD", limit: 20 });
    expect(within(list).queryByText("일정이 겹칩니다")).toBeNull();
  });

  it("열면 읽음으로 바꾸고 해결할 화면으로 간다", async () => {
    const { request } = bridgeWith(1);
    const list = await openNotifications();
    await userEvent.click(within(list).getAllByRole("button", { name: "내 자료 열기" })[0]!);
    expect(await screen.findByRole("heading", { name: "내 자료" })).toBeTruthy();
    expect(requestsTo(request, "/notifications/ntf_1")[0]?.body).toEqual({ status: "READ" });
  });

  it("이미 해결된 알림(404)은 목록에서 빼고 이동하지 않는다", async () => {
    bridgeWith(1, (req) =>
      req.path === "/notifications/ntf_1" ? fail(404, "NOT_FOUND", "알림을 찾을 수 없습니다.") : undefined,
    );
    const list = await openNotifications();
    await userEvent.click(within(list).getAllByRole("button", { name: "내 자료 열기" })[0]!);
    expect(await within(list).findByText("이미 해결된 알림이라 목록에서 뺐어요.")).toBeTruthy();
    expect(within(list).queryByText("첨부할 사전 과제 파일이 보관함에 없습니다")).toBeNull();
    expect(screen.getByRole("heading", { name: "알림" })).toBeTruthy();
  });

  it.each([
    [{ type: "PROFILE", id: "PHONE", analysisId: "ANL_1" }, "files"],
    [{ type: "ANALYSIS", id: "ANL_1", analysisId: "ANL_1" }, "prepare"],
    [{ type: "CANDIDATE", id: "cand_1", analysisId: null }, "schedule"],
    [{ type: "CONNECTOR", id: "con_1", analysisId: null }, "settings"],
  ])("대상 %o는 %s 화면", (target, name) => {
    expect(targetRoute(notification({ target }) as never)?.route.name).toBe(name);
  });

  it("대상이 없으면 이동 버튼을 두지 않는다", () => {
    expect(targetRoute(notification({ target: null }) as never)).toBeNull();
  });
});
