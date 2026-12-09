// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { AppContext, type AppState } from "../app-state";
import { previewKind } from "../components/DocumentPreview";
import { installFakeBridge, ok, requestsTo } from "../test/fake-bridge";
import { ComposeScreen } from "./ComposeScreen";

afterEach(() => {
  delete window.roby;
});

const doc = (patch: Record<string, unknown> = {}) => ({
  documentId: "doc_1",
  title: "김로비 이력서",
  docType: "RESUME",
  fileName: "김로비_이력서.txt",
  mimeType: "text/plain",
  currentVersion: 2,
  sizeBytes: 2048,
  updatedAt: "2026-12-01T03:00:00Z",
  trashedAt: null,
  ...patch,
});

async function openFiles() {
  render(<App />);
  await screen.findByRole("heading", { name: "Gmail" });
  await userEvent.click(screen.getByRole("button", { name: "내 자료" }));
}

describe("내 자료", () => {
  it("휴지통으로 옮기기는 지금 버전으로 B-10을 부른다", async () => {
    const { request } = installFakeBridge({
      handler: (req) => (req.path === "/vault/documents" ? ok({ items: [doc()], nextCursor: null }) : undefined),
    });
    await openFiles();
    await userEvent.click(await screen.findByRole("button", { name: "휴지통으로 옮기기" }));
    expect(await screen.findByText("김로비_이력서.txt을(를) 휴지통으로 옮겼어요.")).toBeTruthy();
    expect(requestsTo(request, "/vault/documents/doc_1/trash")[0]).toMatchObject({
      method: "POST",
      body: { currentVersion: 2 },
    });
    expect(requestsTo(request, "/vault/documents")[0]?.query).toMatchObject({ inTrash: false });
  });

  it("미리보기는 B-09로 받은 글을 보여주고, 내보내기는 Main에 저장을 맡긴다", async () => {
    const { roby } = installFakeBridge({
      handler: (req) => (req.path === "/vault/documents" ? ok({ items: [doc()], nextCursor: null }) : undefined),
    });
    vi.mocked(roby.documentFile).mockResolvedValue({
      ok: true,
      status: 200,
      bytes: new TextEncoder().encode("김로비\n경력 3년"),
      mimeType: "text/plain",
      fileName: "김로비_이력서.txt",
      version: 2,
    });
    vi.mocked(roby.exportDocument).mockResolvedValue({ ok: true, status: 200, body: { fileName: "이력서.txt" } });
    await openFiles();

    await userEvent.click(await screen.findByRole("button", { name: "미리보기" }));
    const dialog = await screen.findByRole("dialog", { name: "김로비_이력서.txt" });
    expect(dialog.querySelector("pre")?.textContent).toBe("김로비\n경력 3년");
    expect(roby.documentFile).toHaveBeenCalledWith("doc_1");
    await userEvent.click(screen.getByRole("button", { name: "닫기" }));

    await userEvent.click(screen.getByRole("button", { name: "내보내기" }));
    expect(await screen.findByText("이력서.txt(으)로 내보냈어요.")).toBeTruthy();
    expect(roby.exportDocument).toHaveBeenCalledWith("doc_1", "김로비_이력서.txt");
  });

  it("휴지통은 inTrash 목록을 보여주고 복원은 B-11을 부른다", async () => {
    const { request } = installFakeBridge({
      handler: (req) =>
        req.path === "/vault/documents"
          ? ok({
              items: req.query?.inTrash === true ? [doc({ trashedAt: "2026-12-08T01:00:00Z" })] : [],
              nextCursor: null,
            })
          : undefined,
    });
    await openFiles();
    await userEvent.click(await screen.findByRole("button", { name: "휴지통" }));
    await userEvent.click(await screen.findByRole("button", { name: "복원" }));
    expect(await screen.findByText("김로비_이력서.txt을(를) 내 자료로 복원했어요.")).toBeTruthy();
    expect(requestsTo(request, "/vault/documents/doc_1/restore")[0]).toMatchObject({
      method: "POST",
      body: { currentVersion: 2 },
    });
  });

  it.each([
    ["application/pdf", "pdf"],
    ["image/png", "image"],
    ["image/jpeg", "image"],
    ["text/plain", "text"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "unsupported"],
  ])("%s 미리보기는 %s", (mime, kind) => {
    expect(previewKind(mime)).toBe(kind);
  });
});

describe("일정 직접 작성", () => {
  it("저장하면 G-07로 후보를 만들고 이번 실행의 초안으로 표시한 뒤 달력으로 간다", async () => {
    const { request } = installFakeBridge({
      handler: (req) => (req.path === "/event-candidates" ? ok({ candidateId: "cand_9" }) : undefined),
    });
    const app = { go: vi.fn(), markSaved: vi.fn() } as unknown as AppState;
    render(
      <AppContext.Provider value={app}>
        <ComposeScreen date="2026-12-24" />
      </AppContext.Provider>,
    );
    await userEvent.type(screen.getByLabelText("일정 제목"), "직무교육");
    await userEvent.click(screen.getByRole("button", { name: "일정 후보 저장" }));

    expect(app.markSaved).toHaveBeenCalledWith("cand_9");
    expect(app.go).toHaveBeenCalledWith({ name: "schedule" });
    expect(requestsTo(request, "/event-candidates")[0]).toMatchObject({
      method: "POST",
      body: {
        title: "직무교육",
        kind: "EVENT",
        allDay: true,
        start: "2026-12-24",
        end: "2026-12-25",
        timeZone: "Asia/Seoul",
      },
    });
  });
});
