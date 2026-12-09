// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { installFakeBridge, ok, requestsTo } from "../test/fake-bridge";
import { fieldItem, type FieldForm } from "./ProfileCard";

afterEach(() => {
  delete window.roby;
});

const phone = {
  fieldId: "FLD002",
  key: "PHONE",
  label: "연락처",
  category: "CONTACT",
  value: "010-****-5678",
  masked: true,
  sourceDocumentId: null,
  validUntil: null,
  revision: 3,
  confirmedAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

function profileHandler(req: { path: string; method: string; query?: Record<string, unknown> }) {
  if (req.path === "/profile/fields" && req.method === "GET") {
    const reveal = req.query?.reveal === true;
    return ok({ items: [reveal ? { ...phone, value: "010-1234-5678", masked: false } : phone], profileRevision: 3 });
  }
  if (req.path === "/profile/fields" && req.method === "PUT") {
    return ok({ items: [{ fieldId: "FLD009", key: "NAME", revision: 1, result: "CREATED" }], profileRevision: 4 });
  }
  if (req.path === "/profile/fields/FLD002") return ok({ fieldId: "FLD002", deleted: true });
  return undefined;
}

async function openProfile() {
  render(<App />);
  await screen.findByRole("heading", { name: "Gmail" });
  await userEvent.click(screen.getByRole("button", { name: "내 자료" }));
  return screen.findByRole("region", { name: "개인정보 항목" });
}

describe("개인정보 항목", () => {
  it("값은 가려서 받고, 보기를 누른 항목만 원문을 받는다", async () => {
    const { request } = installFakeBridge({ handler: profileHandler });
    const card = await openProfile();
    expect(await within(card).findByText("010-****-5678 · 연락처")).toBeTruthy();
    expect(requestsTo(request, "/profile/fields")[0]?.query).toMatchObject({ reveal: false });

    await userEvent.click(within(card).getByRole("button", { name: "보기" }));
    expect(await within(card).findByText("010-1234-5678 · 연락처")).toBeTruthy();
    expect(requestsTo(request, "/profile/fields")[1]?.query).toMatchObject({ reveal: true, keys: "PHONE" });

    await userEvent.click(within(card).getByRole("button", { name: "가리기" }));
    expect(within(card).getByText("010-****-5678 · 연락처")).toBeTruthy();
  });

  it("항목 추가는 이미 있는 키를 고르지 못하게 하고 B-02로 저장한다", async () => {
    const { request } = installFakeBridge({ handler: profileHandler });
    const card = await openProfile();
    await within(card).findByText("연락처");
    await userEvent.click(within(card).getByRole("button", { name: "항목 추가" }));
    const dialog = await screen.findByRole("dialog", { name: "개인정보 항목 추가" });
    const options = within(dialog)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).not.toContain("연락처");
    expect(options[0]).toBe("이름");

    await userEvent.type(within(dialog).getByLabelText("값"), "김로비");
    await userEvent.click(within(dialog).getByRole("button", { name: "암호화해 저장" }));
    expect(await screen.findByText("개인정보를 암호화해 저장했어요.")).toBeTruthy();
    const put = requestsTo(request, "/profile/fields").find((r) => r.method === "PUT");
    expect(put?.body).toEqual({
      items: [
        {
          fieldId: null,
          key: "NAME",
          label: null,
          category: "BASIC",
          value: "김로비",
          validUntil: null,
          revision: null,
        },
      ],
    });
  });

  it("삭제는 확인한 뒤 지금 revision으로 B-03을 부른다", async () => {
    const { request } = installFakeBridge({ handler: profileHandler });
    const card = await openProfile();
    await within(card).findByText("연락처");
    await userEvent.click(within(card).getByRole("button", { name: "삭제" }));
    await userEvent.click(within(card).getByRole("button", { name: "삭제 확인" }));
    expect(await screen.findByText("연락처 항목을 삭제했어요.")).toBeTruthy();
    expect(requestsTo(request, "/profile/fields/FLD002")[0]).toMatchObject({
      method: "DELETE",
      query: { revision: 3 },
    });
  });

  it("직접 입력 항목은 이름이 있어야 하고 정해진 키는 분류를 키에서 정한다", () => {
    const base: FieldForm = {
      fieldId: null,
      revision: null,
      key: "CUSTOM",
      label: " ",
      category: "CAREER",
      value: "3년",
      validUntil: "",
    };
    expect(fieldItem(base)).toEqual({ ok: false, message: "항목 이름을 50자 안으로 입력해 주세요." });
    expect(fieldItem({ ...base, label: "경력" })).toMatchObject({
      ok: true,
      item: { label: "경력", category: "CAREER" },
    });
    expect(fieldItem({ ...base, key: "MAJOR", category: "ETC" })).toMatchObject({
      ok: true,
      item: { label: null, category: "EDUCATION" },
    });
    expect(fieldItem({ ...base, label: "경력", value: "  " })).toEqual({ ok: false, message: "값을 입력해 주세요." });
  });
});

describe("문서 새 버전", () => {
  it("Main에 파일 고르기를 맡기고 바뀐 버전을 알려준다", async () => {
    const doc = {
      documentId: "doc_1",
      title: "김로비 이력서",
      docType: "RESUME",
      fileName: "김로비_이력서.pdf",
      mimeType: "application/pdf",
      currentVersion: 1,
      sizeBytes: 2048,
      updatedAt: "2026-12-01T03:00:00Z",
      trashedAt: null,
    };
    const { roby } = installFakeBridge({
      handler: (req) => (req.path === "/vault/documents" ? ok({ items: [doc], nextCursor: null }) : undefined),
    });
    vi.mocked(roby.addDocumentVersion).mockResolvedValue({
      ok: true,
      status: 201,
      body: { documentId: "doc_1", version: 2, previousVersion: 1, invalidatedApprovals: [], affectedAnalyses: [] },
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Gmail" });
    await userEvent.click(screen.getByRole("button", { name: "내 자료" }));
    await userEvent.click(await screen.findByRole("button", { name: "새 버전" }));
    expect(await screen.findByText(/버전 2\(으\)로 바꿨어요/)).toBeTruthy();
    expect(roby.addDocumentVersion).toHaveBeenCalledWith("doc_1", 1);
  });
});
