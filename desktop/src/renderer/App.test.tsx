// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { fail, installFakeBridge, ok, requestsTo } from "./test/fake-bridge";

afterEach(() => {
  delete window.roby;
});

describe("App", () => {
  it("보관함이 잠겨 있으면 잠금 해제 화면을 보이고, 풀면 작업 화면으로 간다", async () => {
    const { request } = installFakeBridge({ vault: "LOCKED" });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "보관함 잠금 해제" })).toBeTruthy();

    await userEvent.type(screen.getByLabelText("비밀번호"), "roby-test-pass");
    await userEvent.click(screen.getByRole("button", { name: "잠금 해제" }));

    expect(await screen.findByRole("heading", { name: "Gmail" })).toBeTruthy();
    expect(requestsTo(request, "/vault/unlock")[0]?.body).toEqual({ password: "roby-test-pass" });
  });

  it("처음 쓰면 보관함 만들기 화면에서 비밀번호 확인을 검사한다", async () => {
    const { request } = installFakeBridge({ vault: "UNINITIALIZED" });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("비밀번호"), "roby-test-pass");
    await userEvent.type(screen.getByLabelText("비밀번호 확인"), "different-pass");
    await userEvent.click(screen.getByRole("button", { name: "보관함 만들기" }));
    expect(await screen.findByText("비밀번호 확인이 같지 않아요.")).toBeTruthy();
    expect(requestsTo(request, "/vault/setup")).toHaveLength(0);
  });

  it("사이드바로 화면을 옮기고 지금 메뉴를 표시한다", async () => {
    installFakeBridge();
    render(<App />);
    await screen.findByRole("heading", { name: "Gmail" });
    const nav = screen.getByRole("navigation", { name: "주 메뉴" });

    await userEvent.click(screen.getByRole("button", { name: "처리 기록" }));
    expect(await screen.findByRole("heading", { level: 1, name: "처리 기록" })).toBeTruthy();
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe("처리 기록");

    await userEvent.click(screen.getByRole("button", { name: "설정" }));
    expect(await screen.findByRole("heading", { level: 1, name: "설정" })).toBeTruthy();
  });

  it("메일을 검색어와 첨부파일 조건으로 찾는다", async () => {
    const { request } = installFakeBridge({
      handler: (req) =>
        req.path === "/mail/messages"
          ? ok({
              items: [
                {
                  messageId: "msg_1",
                  subject: "직무교육 안내",
                  from: "교육팀",
                  receivedAt: "2026-11-29T12:53:00Z",
                  snippet: "12월 직무교육 일정입니다.",
                  hasAttachment: true,
                  importedSourceId: null,
                },
              ],
              nextCursor: null,
            })
          : undefined,
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("메일 검색어"), "직무교육");
    await userEvent.click(screen.getByRole("button", { name: "첨부파일 있는 메일" }));
    await userEvent.click(screen.getByRole("button", { name: "검색" }));

    expect(await screen.findByText("Gmail 검색 결과 · 직무교육")).toBeTruthy();
    expect(requestsTo(request, "/mail/messages")[0]?.query).toMatchObject({
      keywords: "직무교육",
      hasAttachment: true,
    });
  });

  it("처리 기록 필터는 실패=FAILED, 시연=BLOCKED로 이번 실행 기록만 찾는다", async () => {
    const { request } = installFakeBridge();
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "처리 기록" }));
    await screen.findByRole("heading", { level: 1, name: "처리 기록" });

    await userEvent.click(screen.getByRole("button", { name: "실패" }));
    await waitFor(() => expect(requestsTo(request, "/audit-logs").at(-1)?.query?.result).toBe("FAILED"));
    await userEvent.click(screen.getByRole("button", { name: "시연" }));
    await waitFor(() => expect(requestsTo(request, "/audit-logs").at(-1)?.query?.result).toBe("BLOCKED"));
    expect(requestsTo(request, "/audit-logs").at(-1)?.query?.from).toBe("2026-12-09T12:00:00.000Z");
  });

  it("Google Calendar 연결은 이미 허용한 Gmail과 함께 요청하고 로그인 창을 연다", async () => {
    const { request, roby } = installFakeBridge({
      handler: (req) => {
        if (req.path === "/connectors") {
          return ok({
            items: [
              {
                connectorId: "con_1",
                status: "CONNECTED",
                accountEmail: "roby.user@example.com",
                grantedScopes: [],
                features: { gmailRead: true, calendarRead: false },
                connectedAt: "2026-12-09T12:00:00Z",
                lastUsedAt: null,
              },
            ],
          });
        }
        if (req.path === "/connectors/google/connect") {
          return ok({
            connectorId: "con_1",
            status: "CONNECTING",
            authUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=test",
            expiresIn: 600,
          });
        }
        return undefined;
      },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "설정" }));
    await userEvent.click(await screen.findByRole("button", { name: "Google Calendar 연결" }));

    await waitFor(() =>
      expect(roby.openGoogleAuth).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=test"),
    );
    const features = requestsTo(request, "/connectors/google/connect")[0]?.body as { features: string[] };
    expect([...features.features].sort()).toEqual(["CALENDAR_READ", "GMAIL_READ"]);
  });

  it("어느 화면에서든 잠김(423) 응답을 받으면 잠금 해제 화면으로 바뀐다", async () => {
    installFakeBridge({
      handler: (req) =>
        req.path === "/mail/messages" ? fail(423, "VAULT_LOCKED", "보관함이 잠겨 있습니다.") : undefined,
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "최근 메일" }));
    expect(await screen.findByRole("heading", { name: "보관함 잠금 해제" })).toBeTruthy();
  });

  it("백엔드에 닿지 못하면 시작 실패를 알린다", async () => {
    installFakeBridge({
      handler: (req) =>
        req.path === "/system/status"
          ? {
              ok: false,
              status: 0,
              body: { error: { code: "BACKEND_UNAVAILABLE", message: "로비 백엔드에 연결하지 못했습니다." } },
            }
          : undefined,
    });
    render(<App />);
    expect(await screen.findByText("로비를 시작하지 못했어요")).toBeTruthy();
    expect(screen.getByText("로비 백엔드에 연결하지 못했습니다.")).toBeTruthy();
  });
});
