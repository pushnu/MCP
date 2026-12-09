// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiRequest } from "../api/bridge";
import { App } from "../App";
import { AppContext, type AppState } from "../app-state";
import { installFakeBridge, ok, requestsTo } from "../test/fake-bridge";
import { defaultFileName, mappingsFor, PrepareScreen } from "./PrepareScreen";

afterEach(() => {
  delete window.roby;
});

const template = {
  templateId: "TPL_2",
  name: "참가자 정보 확인서",
  version: 2,
  format: "DOCX",
  fields: [
    { fieldKey: "participant_name", label: "참가자 이름", required: true, profileKey: "NAME" },
    { fieldKey: "phone", label: "연락처", required: true, profileKey: "PHONE" },
    { fieldKey: "written_date", label: "작성일", required: true, profileKey: null },
  ],
};

const input = (key: string, label: string, status: string, patch: Record<string, unknown> = {}) => ({
  requirementId: `FRQ_${key}`,
  key,
  label,
  required: true,
  status,
  profileFieldId: status === "READY" ? key : null,
  maskedValue: status === "READY" ? "김*비" : null,
  usedInFormIds: ["TPL_2"],
  ...patch,
});

const preparation = (patch: Record<string, unknown> = {}) => ({
  checkId: "PRP_1",
  analysisId: "ANL_1",
  overall: "NOT_READY",
  inputInfo: {
    status: "NOT_READY",
    readyCount: 1,
    missingCount: 1,
    items: [input("NAME", "이름", "READY"), input("PHONE", "연락처", "MISSING")],
  },
  attachments: {
    status: "READY",
    readyCount: 1,
    missingCount: 0,
    items: [
      {
        requirementId: "FRQ_A",
        name: "사전 과제 파일",
        docType: "ASSIGNMENT",
        required: true,
        status: "READY",
        documentId: "doc_1",
        documentVersion: 1,
        expiresAt: null,
        issuedAt: null,
        maxIssueAgeDays: null,
      },
    ],
  },
  forms: [
    {
      requirementId: "REQ_1",
      name: "참가자 정보 확인서",
      templateId: "TPL_2",
      status: "TO_BE_DRAFTED",
      draftId: null,
      inputRequirementIds: ["FRQ_NAME", "FRQ_PHONE"],
    },
  ],
  notifications: [],
  checkedAt: "2026-12-09T03:00:00Z",
  ...patch,
});

const approval = {
  approvalId: "apr_1",
  status: "PENDING",
  actionType: "DOCUMENT_DRAFT",
  purpose: "참가자 정보 확인서 초안 작성",
  summary: {
    usedFields: ["이름"],
    resources: ["개인정보 프로필 v3", "참가자 정보 확인서 양식 v2"],
    output: "보관함 안 초안 (암호화)",
    externalTransfer: "없음",
    calendarChanges: null,
  },
  scopeHash: "sha256:abc",
  expiresAt: "2026-12-09T03:10:00Z",
};

const draft = (reveal: boolean) => ({
  draftId: "drf_1",
  analysisId: "ANL_1",
  approvalId: "apr_1",
  templateId: "TPL_2",
  templateVersion: 2,
  status: "CREATED",
  fields: [
    {
      fieldKey: "participant_name",
      label: "참가자 이름",
      value: reveal ? "김로비" : "김*비",
      masked: !reveal,
      source: { profileFieldId: "NAME", revision: 3 },
    },
  ],
  emptyFields: [{ fieldKey: "phone", label: "연락처", reason: "NOT_IN_APPROVAL" }],
  missing: [{ type: "INPUT", requirementId: "FRQ_PHONE", label: "연락처", reason: "MISSING" }],
  exports: [],
  createdAt: "2026-12-09T03:01:00Z",
});

function handler(req: ApiRequest) {
  if (req.path === "/templates") return ok({ items: [template] });
  if (req.path === "/analyses/ANL_1/preparation") return ok(preparation());
  if (req.path === "/approvals") return ok(approval);
  if (req.path === "/approvals/apr_1/decision") return ok({ approvalId: "apr_1", status: "APPROVED" });
  if (req.path === "/drafts") return ok({ draftId: "drf_1", approvalId: "apr_1" });
  if (req.path === "/drafts/drf_1") return ok(draft(req.query?.reveal === true));
  return undefined;
}

function renderPrepare() {
  const app = { go: vi.fn() } as unknown as AppState;
  render(
    <AppContext.Provider value={app}>
      <PrepareScreen analysisId="ANL_1" sourceTitle="직무교육 참가 안내" />
    </AppContext.Provider>,
  );
  return app;
}

describe("서류 준비 (D-01·D-02)", () => {
  it("고른 양식과 범위로 준비 상태를 확인하고 묶음별로 보여준다", async () => {
    const { request } = installFakeBridge({ handler });
    renderPrepare();
    await screen.findByRole("option", { name: "참가자 정보 확인서 v2" });
    await userEvent.selectOptions(screen.getByLabelText("양식"), "TPL_2");
    await userEvent.click(screen.getByRole("checkbox", { name: "경력" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "신분증" }));
    await userEvent.click(screen.getByRole("button", { name: "준비 상태 확인" }));

    const result = await screen.findByRole("region", { name: "준비 상태" });
    expect(within(result).getByText("이름")).toBeTruthy();
    expect(within(result).getByText(/김\*비/)).toBeTruthy();
    expect(within(result).getByText("사전 과제 파일 · 과제")).toBeTruthy();
    expect(within(result).getByRole("button", { name: "내 자료로 가기" })).toBeTruthy();
    expect(requestsTo(request, "/analyses/ANL_1/preparation")[0]?.body).toEqual({
      templateId: "TPL_2",
      scope: {
        profileCategories: ["BASIC", "CONTACT", "EDUCATION"],
        documentTypes: ["RESUME", "CERTIFICATE", "TRANSCRIPT", "ASSIGNMENT", "PHOTO", "ID_CARD"],
      },
    });
  });

  it("양식을 고르지 않으면 templateId를 보내지 않는다", async () => {
    const { request } = installFakeBridge({ handler });
    renderPrepare();
    await userEvent.click(screen.getByRole("button", { name: "준비 상태 확인" }));
    await screen.findByRole("region", { name: "준비 상태" });
    expect(requestsTo(request, "/analyses/ANL_1/preparation")[0]?.body).not.toHaveProperty("templateId");
  });
});

describe("초안 (E-01·E-03·D-03·D-04·D-05)", () => {
  it("준비된 정보만 승인받아 초안을 만들고 값을 가려 보여준다", async () => {
    const { request } = installFakeBridge({ handler });
    renderPrepare();
    await screen.findByRole("option", { name: "참가자 정보 확인서 v2" });
    await userEvent.click(screen.getByRole("button", { name: "준비 상태 확인" }));
    await userEvent.click(await screen.findByRole("button", { name: "초안 만들기" }));

    const panel = await screen.findByRole("region", { name: "승인 요청" });
    expect(within(panel).getByText("이름")).toBeTruthy();
    expect(within(panel).getByText("개인정보 프로필 v3, 참가자 정보 확인서 양식 v2")).toBeTruthy();
    expect(requestsTo(request, "/approvals")[0]?.body).toEqual({
      actionType: "DOCUMENT_DRAFT",
      purpose: "참가자 정보 확인서 초안 작성",
      analysisId: "ANL_1",
      target: {
        templateId: "TPL_2",
        fieldMappings: [{ fieldKey: "participant_name", profileFieldId: "NAME" }],
        documentIds: ["doc_1"],
      },
    });
    expect(requestsTo(request, "/drafts")).toHaveLength(0);

    await userEvent.click(within(panel).getByRole("button", { name: "승인하고 초안 만들기" }));
    expect(await screen.findByText("참가자 정보 확인서 초안을 보관함 안에 만들었어요.")).toBeTruthy();
    expect(requestsTo(request, "/approvals/apr_1/decision")[0]?.body).toEqual({
      decision: "APPROVE",
      scopeHash: "sha256:abc",
    });
    const createBody = requestsTo(request, "/drafts")[0]?.body as { approvalId: string; operationId: string };
    expect(createBody.approvalId).toBe("apr_1");
    expect(createBody.operationId).toMatch(/^[0-9a-f-]{36}$/);

    const card = await screen.findByRole("region", { name: "초안" });
    expect(await within(card).findByText("김*비")).toBeTruthy();
    expect(within(card).getByText("비어 있음 · 내보낸 파일에 직접 적어 주세요")).toBeTruthy();
    expect(within(card).getByText(/빈 칸은 초안에 넣지 않았어요/)).toBeTruthy();
    expect(within(card).getByText("아직 부족한 필수 항목")).toBeTruthy();
    await userEvent.click(within(card).getByRole("button", { name: "값 보기" }));
    expect(await within(card).findByText("김로비")).toBeTruthy();
  });

  it("거절하면 초안을 만들지 않는다", async () => {
    const { request } = installFakeBridge({ handler });
    renderPrepare();
    await screen.findByRole("option", { name: "참가자 정보 확인서 v2" });
    await userEvent.click(screen.getByRole("button", { name: "준비 상태 확인" }));
    await userEvent.click(await screen.findByRole("button", { name: "초안 만들기" }));
    await userEvent.click(await screen.findByRole("button", { name: "거절" }));
    expect(await screen.findByText("승인을 거절했어요. 초안을 만들지 않았어요.")).toBeTruthy();
    expect(requestsTo(request, "/approvals/apr_1/decision")[0]?.body).toMatchObject({ decision: "REJECT" });
    expect(requestsTo(request, "/drafts")).toHaveLength(0);
  });

  it("채울 개인정보가 없으면 승인을 요청하지 않는다", async () => {
    const { request } = installFakeBridge({
      handler: (req) =>
        req.path === "/analyses/ANL_1/preparation"
          ? ok(
              preparation({
                inputInfo: {
                  status: "NOT_READY",
                  readyCount: 0,
                  missingCount: 2,
                  items: [input("NAME", "이름", "MISSING")],
                },
              }),
            )
          : handler(req),
    });
    renderPrepare();
    await screen.findByRole("option", { name: "참가자 정보 확인서 v2" });
    await userEvent.click(screen.getByRole("button", { name: "준비 상태 확인" }));
    await userEvent.click(await screen.findByRole("button", { name: "초안 만들기" }));
    expect(await screen.findByText(/이 양식에 채울 개인정보가 없어요/)).toBeTruthy();
    expect(requestsTo(request, "/approvals")).toHaveLength(0);
  });

  it("내보내기는 평문 경고를 보여준 뒤에만 Main에 맡긴다", async () => {
    const { roby } = installFakeBridge({
      handler: (req) =>
        req.path === "/analyses/ANL_1/preparation"
          ? ok(
              preparation({
                forms: [{ ...preparation().forms[0], status: "DRAFTED", draftId: "drf_1" }],
              }),
            )
          : handler(req),
    });
    vi.mocked(roby.exportDraft).mockResolvedValue({ ok: true, status: 200, body: { fileName: "확인서.docx" } });
    renderPrepare();
    await userEvent.click(screen.getByRole("button", { name: "준비 상태 확인" }));
    await userEvent.click(await screen.findByRole("button", { name: "초안 열기" }));
    const card = await screen.findByRole("region", { name: "초안" });
    await within(card).findByText("김*비");

    await userEvent.click(within(card).getByRole("button", { name: "DOCX로 내보내기" }));
    expect(within(card).getByText("내보낸 사본은 보관함의 보호를 받지 않습니다")).toBeTruthy();
    expect(roby.exportDraft).not.toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "알고 내보내기" }));
    expect(await within(card).findByText("확인서.docx(으)로 내보냈어요.")).toBeTruthy();
    expect(roby.exportDraft).toHaveBeenCalledWith("drf_1", expect.stringMatching(/^참가자_정보_확인서_\d{8}\.docx$/));
  });
});

describe("도움 함수", () => {
  it("양식 칸은 같은 키로 준비된 개인정보에만 잇는다", () => {
    expect(
      mappingsFor(
        template as never,
        [input("NAME", "이름", "READY"), input("PHONE", "연락처", "OUT_OF_SCOPE")] as never,
      ),
    ).toEqual([{ fieldKey: "participant_name", profileFieldId: "NAME" }]);
  });

  it("기본 파일 이름은 양식이름_한국날짜.docx", () => {
    expect(defaultFileName("참가자 정보 확인서", new Date("2026-12-09T16:00:00Z"))).toBe(
      "참가자_정보_확인서_20261210.docx",
    );
  });
});

describe("메일에서 서류 준비로", () => {
  it("분석한 적 있는 메일만 서류 준비를 누를 수 있다", async () => {
    installFakeBridge({
      handler: (req) => {
        if (req.path === "/sources" && req.method === "POST")
          return ok({
            sourceId: "src_1",
            sourceType: "NOTICE_TEXT",
            title: "안내",
            blockCount: 1,
            alreadyExists: true,
          });
        if (req.path === "/sources/src_1")
          return ok({
            sourceId: "src_1",
            sourceType: "NOTICE_TEXT",
            title: "직무교육 참가 안내",
            sender: null,
            receivedAt: null,
            blocks: [],
            attachments: [],
            gmail: null,
            analysisIds: ["ANL_0", "ANL_1"],
          });
        return handler(req);
      },
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Gmail" });
    await userEvent.click(screen.getByRole("button", { name: "붙여넣기" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("제목"), "안내");
    await userEvent.type(within(dialog).getByLabelText("본문"), "본문");
    await userEvent.click(within(dialog).getByRole("button", { name: "등록" }));
    await userEvent.click(await screen.findByRole("button", { name: "서류 준비" }));
    expect(await screen.findByRole("heading", { name: "서류 준비" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "직무교육 참가 안내" })).toBeTruthy();
  });
});
