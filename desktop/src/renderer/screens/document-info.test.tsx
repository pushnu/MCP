// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../App";
import { fail, installFakeBridge, ok, requestsTo } from "../test/fake-bridge";

afterEach(() => {
  delete window.roby;
});

const item = {
  documentId: "doc_1",
  title: "김로비 이력서",
  docType: "RESUME",
  fileName: "김로비_이력서.pdf",
  mimeType: "application/pdf",
  currentVersion: 2,
  sizeBytes: 210944,
  updatedAt: "2026-12-02T00:00:00Z",
  trashedAt: null,
};

const detail = (patch: Record<string, unknown> = {}) => ({
  ...item,
  issuedAt: "2026-11-30",
  expiresAt: null,
  tags: ["지원서"],
  integrity: "OK",
  versions: [
    { version: 1, sizeBytes: 204800, note: null, createdAt: "2026-12-01T00:00:00Z" },
    { version: 2, sizeBytes: 210944, note: "경력 추가", createdAt: "2026-12-02T00:00:00Z" },
  ],
  linkedProfileFieldIds: ["pf_1"],
  createdAt: "2026-12-01T00:00:00Z",
  ...patch,
});

async function openInfo(response: ReturnType<typeof ok>) {
  const fake = installFakeBridge({
    handler: (req) => {
      if (req.path === "/vault/documents") return ok({ items: [item], nextCursor: null });
      if (req.path === "/vault/documents/doc_1") return response;
      return undefined;
    },
  });
  render(<App />);
  await screen.findByRole("heading", { name: "Gmail" });
  await userEvent.click(screen.getByRole("button", { name: "내 자료" }));
  await userEvent.click(await screen.findByRole("button", { name: "정보" }));
  return { ...fake, dialog: within(await screen.findByRole("dialog")) };
}

describe("문서 정보", () => {
  it("무결성 검사와 함께 B-06을 부르고 버전 이력을 최신부터 보여준다", async () => {
    const { request, dialog } = await openInfo(ok(detail()));
    expect(await dialog.findByText("이상 없음")).toBeTruthy();
    expect(requestsTo(request, "/vault/documents/doc_1")[0]).toMatchObject({
      method: "GET",
      query: { verify: true },
    });
    expect(dialog.getByText("이력서")).toBeTruthy();
    expect(dialog.getByText("2026-11-30")).toBeTruthy();
    expect(dialog.getByText("지원서")).toBeTruthy();
    expect(dialog.getByText("1개 항목")).toBeTruthy();

    const versions = dialog.getAllByRole("listitem").map((li) => li.textContent);
    expect(versions[0]).toContain("버전 2");
    expect(versions[0]).toContain("현재");
    expect(versions[0]).toContain("경력 추가");
    expect(versions[1]).toContain("버전 1");
    expect(versions[1]).not.toContain("현재");
  });

  it("무결성 검사에 실패하면 서류 준비에 쓰지 않는다고 알린다", async () => {
    const { dialog } = await openInfo(ok(detail({ integrity: "FAILED" })));
    expect(await dialog.findByText("손상됨")).toBeTruthy();
    expect(dialog.getByText(/서류 준비와 작성에 쓰지 않아요/)).toBeTruthy();
  });

  it("문서가 없으면 서버의 안내를 보여준다", async () => {
    const { dialog } = await openInfo(fail(404, "NOT_FOUND", "문서를 찾을 수 없습니다."));
    expect(await dialog.findByText("문서를 찾을 수 없습니다.")).toBeTruthy();
  });
});
