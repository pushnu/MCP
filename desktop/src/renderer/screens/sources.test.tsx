// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { fail, installFakeBridge, ok, requestsTo } from "../test/fake-bridge";

afterEach(() => {
  delete window.roby;
});

const source = (patch: Record<string, unknown> = {}) => ({
  sourceId: "src_1",
  sourceType: "NOTICE_TEXT",
  title: "직무교육 참가 안내",
  sender: { name: "예시교육원", email: null },
  receivedAt: null,
  blocks: [{ blockId: "b1", order: 1, text: "12월 15일 오후 2시에 시작합니다." }],
  attachments: [],
  gmail: null,
  analysisIds: [],
  ...patch,
});

const created = {
  sourceId: "src_1",
  sourceType: "NOTICE_TEXT",
  title: "직무교육 참가 안내",
  blockCount: 1,
  alreadyExists: false,
};

const importResult = (patch: Record<string, unknown> = {}) => ({
  importId: "imp_1",
  origin: "ICS_URL",
  sourceId: "src_9",
  totalEvents: 3,
  createdCandidates: 2,
  updatedCandidates: 0,
  skippedDuplicates: 1,
  cancelledEvents: 0,
  candidateIds: ["cand_1", "cand_2"],
  errors: [],
  ...patch,
});

async function openApp() {
  render(<App />);
  await screen.findByRole("heading", { name: "Gmail" });
}

describe("메일·공지 직접 넣기 (C-01)", () => {
  it("붙여넣은 공지는 NOTICE_TEXT로 등록하고 미리보기에 띄운다", async () => {
    const { request } = installFakeBridge({
      handler: (req) => {
        if (req.path === "/sources" && req.method === "POST") return ok(created);
        if (req.path === "/sources/src_1") return ok(source());
        return undefined;
      },
    });
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "붙여넣기" }));
    const dialog = screen.getByRole("dialog", { name: "메일·공지 붙여넣기" });
    await userEvent.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(within(dialog).getByText("제목과 본문을 모두 넣어 주세요.")).toBeTruthy();

    await userEvent.type(within(dialog).getByLabelText("보낸 사람·기관 (선택)"), "예시교육원");
    await userEvent.type(within(dialog).getByLabelText("제목"), "직무교육 참가 안내");
    await userEvent.type(within(dialog).getByLabelText("본문"), "12월 15일 오후 2시에 시작합니다.");
    await userEvent.click(within(dialog).getByRole("button", { name: "등록" }));

    expect(await screen.findByRole("heading", { name: "직무교육 참가 안내" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("받는 사람")).toBeNull();
    expect(requestsTo(request, "/sources")[0]).toMatchObject({
      method: "POST",
      body: {
        sourceType: "NOTICE_TEXT",
        title: "직무교육 참가 안내",
        text: "12월 15일 오후 2시에 시작합니다.",
        sender: "예시교육원",
      },
    });
    expect(screen.getByRole("button", { name: "일정 찾기" })).toBeTruthy();
  });

  it("메일 파일은 Main에 고르기를 맡기고, 이미 있던 출처면 알려준다", async () => {
    const { roby } = installFakeBridge({
      handler: (req) => (req.path === "/sources/src_1" ? ok(source({ sourceType: "MAIL_FILE" })) : undefined),
    });
    vi.mocked(roby.addSourceFile).mockResolvedValue({
      ok: true,
      status: 200,
      body: { ...created, alreadyExists: true },
    });
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "메일 파일" }));
    expect(roby.addSourceFile).toHaveBeenCalledWith("MAIL");
    expect(await screen.findByText("같은 내용이 이미 있어 그 출처를 열었어요.")).toBeTruthy();
  });

  it("파일 등록이 실패하면 이유를 보여준다", async () => {
    const { roby } = installFakeBridge();
    vi.mocked(roby.addSourceFile).mockResolvedValue(
      fail(415, "UNSUPPORTED_FILE_TYPE", "지원하지 않는 파일 형식입니다."),
    );
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "공지 파일" }));
    expect(await screen.findByText("지원하지 않는 파일 형식입니다.")).toBeTruthy();
    expect(roby.addSourceFile).toHaveBeenCalledWith("NOTICE");
  });
});

describe("ICS 가져오기 (G-01)", () => {
  it("메일의 .ics 첨부는 먼저 저장한 뒤 첨부 방식으로 가져온다", async () => {
    const mail = {
      messageId: "msg_1",
      threadId: "th_1",
      subject: "교육 일정표",
      from: { name: "예시교육원", email: "edu@example.org" },
      receivedAt: "2026-12-01T00:00:00Z",
      snippet: "일정 파일을 보냅니다",
      hasAttachments: true,
      hasIcs: true,
      importedSourceId: "src_1",
    };
    const detail = source({
      sourceType: "MAIL_GMAIL",
      title: "교육 일정표",
      gmail: { messageId: "msg_1", threadId: "th_1" },
      attachments: [
        { attachmentId: "att_1", fileName: "edu.ics", mimeType: "text/calendar", sizeBytes: 900, imported: false },
      ],
    });
    const { request } = installFakeBridge({
      handler: (req) => {
        if (req.path === "/mail/messages") return ok({ items: [mail], nextCursor: null, appliedQuery: "" });
        if (req.path === "/sources/src_1") return ok(detail);
        if (req.path === "/mail/messages/msg_1/import") return ok({ sourceId: "src_1", attachments: [] });
        if (req.path === "/calendar/imports/ics") return ok(importResult({ origin: "MAIL_ATTACHMENT" }));
        return undefined;
      },
    });
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "최근 메일" }));
    await userEvent.click(await screen.findByRole("button", { name: /교육 일정표/ }));
    await userEvent.click(await screen.findByRole("button", { name: "edu.ics 일정 가져오기" }));

    expect(await screen.findByText(/첨부 일정 파일에서 일정 3개를 확인했어요/)).toBeTruthy();
    expect(requestsTo(request, "/mail/messages/msg_1/import")[0]?.body).toEqual({ attachmentIds: ["att_1"] });
    expect(requestsTo(request, "/calendar/imports/ics")[0]?.body).toEqual({
      sourceId: "src_1",
      attachmentId: "att_1",
      defaultTimeZone: "Asia/Seoul",
    });
  });

  it("달력에서 https 주소로 가져오고 결과를 알려준다", async () => {
    const { request } = installFakeBridge({
      handler: (req) =>
        req.path === "/calendar/imports/ics"
          ? ok(importResult({ errors: [{ uid: null, reason: "날짜 없음" }] }))
          : undefined,
    });
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "일정" }));
    await userEvent.click(await screen.findByRole("button", { name: "ICS 가져오기" }));
    const dialog = screen.getByRole("dialog", { name: "ICS 가져오기" });
    const input = within(dialog).getByLabelText("구독 주소 (https)");
    await userEvent.type(input, "http://example.org/edu.ics");
    await userEvent.click(within(dialog).getByRole("button", { name: "주소에서 가져오기" }));
    expect(within(dialog).getByText("https://로 시작하는 주소를 넣어 주세요.")).toBeTruthy();
    expect(requestsTo(request, "/calendar/imports/ics")).toHaveLength(0);

    await userEvent.clear(input);
    await userEvent.type(input, "https://example.org/edu.ics");
    await userEvent.click(within(dialog).getByRole("button", { name: "주소에서 가져오기" }));
    expect(
      await screen.findByText(
        "ICS 주소에서 일정 3개를 확인했어요. 새 후보 2개, 바뀐 후보 0개, 중복 1개. 읽지 못한 일정 1개는 건너뛰었어요.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(requestsTo(request, "/calendar/imports/ics")[0]?.body).toEqual({
      url: "https://example.org/edu.ics",
      defaultTimeZone: "Asia/Seoul",
    });
  });

  it("ICS 파일은 Main이 고르고, 취소하면 창을 그대로 둔다", async () => {
    const { roby } = installFakeBridge();
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "일정" }));
    await userEvent.click(await screen.findByRole("button", { name: "ICS 가져오기" }));
    await userEvent.click(screen.getByRole("button", { name: "파일 고르기" }));
    expect(roby.importIcsFile).toHaveBeenCalledWith("Asia/Seoul");
    expect(screen.getByRole("dialog", { name: "ICS 가져오기" })).toBeTruthy();

    vi.mocked(roby.importIcsFile).mockResolvedValue({
      ok: true,
      status: 200,
      body: importResult({ origin: "ICS_FILE" }),
    });
    await userEvent.click(screen.getByRole("button", { name: "파일 고르기" }));
    expect(await screen.findByText(/ICS 파일에서 일정 3개를 확인했어요/)).toBeTruthy();
  });
});
