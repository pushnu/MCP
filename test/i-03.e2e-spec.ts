import { randomUUID } from "node:crypto";
import request from "supertest";
import { AuditService } from "../src/audit/audit.service.js";
import { PreparationService } from "../src/document/preparation.service.js";
import { DEMO_MAIL, demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, TEST_TOKEN, type TestApp } from "./support/test-app.js";
import { seedTemplates, TemplateFixture } from "./support/templates.js";

const URL = "/api/audit-logs";
// 가상 인물 김로비의 시험용 비밀번호와 값. 기록에 나오면 안 된다.
const PASSWORD = "roby-audit-password";
const SECRETS = {
  NAME: ["BASIC", "김로비"],
  PHONE: ["CONTACT", "010-1234-5678"],
  EMAIL: ["CONTACT", "roby@example.com"],
  BANK_ACCOUNT: ["FINANCE", "110-123-456789"],
} as const;

describe("I-03 실행 기록 조회", () => {
  let t: TestApp;
  let fixture: TemplateFixture;
  let ai: FakeAnalysisProvider;

  beforeEach(async () => {
    fixture = new TemplateFixture();
    ai = new FakeAnalysisProvider();
    ai.analyze.mockResolvedValue(demoAiResult());
    t = await createTestApp({ imports: [fakeAiModule(ai)], overrides: [fixture.override()], seed: seedTemplates });
  });
  afterEach(async () => {
    await t.close();
    fixture.remove();
  });

  const http = () => request(t.app.getHttpServer());
  const list = (query = "") => http().get(`${URL}${query}`).set(AUTH);
  const audit = () => t.app.get(AuditService);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");

  async function saveProfile(): Promise<void> {
    const items = Object.entries(SECRETS).map(([key, [category, value]]) => ({
      fieldId: null,
      key,
      label: null,
      category,
      value,
      validUntil: null,
      sourceDocumentId: null,
      revision: null,
    }));
    expect((await http().put("/api/profile/fields").set(AUTH).send({ items })).status).toBe(200);
  }

  /** 시연 흐름: 분석 → D-02에서 BASIC·CONTACT만 허용 → MCP 도구가 FINANCE를 요청해 차단 */
  async function blockedToolCall(): Promise<string> {
    const { analysisId } = await startAnalysis(t, DEMO_MAIL);
    expect(await waitForAnalysis(t, analysisId)).toBe("SUCCEEDED");
    const prep = await http()
      .post(`/api/analyses/${analysisId}/preparation`)
      .set(AUTH)
      .send({ scope: { profileCategories: ["BASIC", "CONTACT"], documentTypes: ["ASSIGNMENT"] }, notify: false });
    expect(prep.status).toBe(200);
    expect(() => t.app.get(PreparationService).checkForTool(analysisId, { profileCategories: ["FINANCE"] })).toThrow();
    return analysisId;
  }

  describe("공통", () => {
    beforeEach(() => t.unlock());

    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(URL)).status).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      const res = await list();
      expect(res.status).toBe(423);
      expect(res.body.error.code).toBe("VAULT_LOCKED");
    });

    it.each([
      ["정의되지 않은 쿼리", "?page=1"],
      ["명세에 없는 action", "?action=VAULT_LOCKED"],
      ["알 수 없는 result", "?result=OK"],
      ["시각 형식 오류", "?from=2026-12-01 09:00"],
      ["from이 to보다 늦음", "?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z"],
      ["limit 0", "?limit=0"],
      ["깨진 cursor", "?cursor=abc"],
    ])("%s는 400", async (_name, query) => {
      const res = await list(query);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });
  });

  it("범위 밖 FINANCE를 요청한 도구 호출이 BLOCKED·SCOPE_MISMATCH·MCP로 남고 명세 예시와 같은 구조다", async () => {
    t.unlock();
    await saveProfile();
    await blockedToolCall();
    const res = await list("?result=BLOCKED");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          logId: expect.stringMatching(/^LOG_[0-9a-f-]{36}$/),
          occurredAt: iso(t.clock.now()),
          actor: "AI_TOOL",
          channel: "MCP",
          action: "TOOL_CALL",
          result: "BLOCKED",
          reasonCode: "SCOPE_MISMATCH",
          approvalId: null,
          operationId: null,
          target: { type: "PROFILE_CATEGORY", id: "FINANCE" },
          usedFields: ["계좌번호"],
          message: "승인되지 않은 정보(계좌번호) 조회 요청을 차단했습니다.",
        },
      ],
      nextCursor: null,
    });
  });

  it("개인정보 값·비밀번호·토큰·전송 본문을 쓴 전체 흐름을 돌린 뒤 audit_logs에 그 문자열이 없다", async () => {
    const setup = await http()
      .post("/api/vault/setup")
      .set(AUTH)
      .send({ password: PASSWORD, passwordConfirm: PASSWORD });
    expect(setup.status).toBe(201);
    await saveProfile();
    await blockedToolCall();

    const rows = JSON.stringify(t.db.conn.prepare("SELECT * FROM audit_logs").all());
    const listed = JSON.stringify((await list("?limit=100")).body);
    const forbidden = [
      PASSWORD,
      TEST_TOKEN,
      ...Object.values(SECRETS).map(([, value]) => value),
      "직무교육 참가를 안내드립니다",
      "사전 과제 파일을 함께 제출",
    ];
    for (const text of forbidden) {
      expect(rows).not.toContain(text);
      expect(listed).not.toContain(text);
    }
    // 내부 기록(보관함 설정)은 남지만 이 API에는 나오지 않는다.
    expect(rows).toContain("VAULT_SETUP");
    expect(listed).not.toContain("VAULT_SETUP");
    expect((await list("?limit=100")).body.items.map((i: { action: string }) => i.action).sort()).toEqual([
      "AI_TRANSFER",
      "TOOL_CALL",
    ]);
  });

  it("INTERNAL 경로의 기록은 빼고 최신순으로 준다", async () => {
    t.unlock();
    audit().write({ actor: "SYSTEM", channel: "INTERNAL", action: "TOOL_CALL", result: "SUCCEEDED" });
    audit().write({
      actor: "USER",
      channel: "HTTP",
      action: "AI_TRANSFER",
      result: "SUCCEEDED",
      targetType: "ANALYSIS",
      targetId: "ANL_a",
    });
    t.clock.value += 10;
    audit().write({ actor: "AI_TOOL", channel: "MCP", action: "TOOL_CALL", result: "SUCCEEDED" });
    const res = await list();
    expect(res.body.items.map((i: { action: string; channel: string }) => [i.action, i.channel])).toEqual([
      ["TOOL_CALL", "MCP"],
      ["AI_TRANSFER", "HTTP"],
    ]);
    expect(res.body.items[1]).toEqual(
      expect.objectContaining({ target: { type: "ANALYSIS", id: "ANL_a" }, usedFields: [], reasonCode: null }),
    );
    expect(res.body.items[0].target).toBeNull();
  });

  it("action·result·approvalId·targetId·from·to로 거르고 limit·cursor로 나눠 받는다", async () => {
    t.unlock();
    const approval = randomUUID();
    t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'DOCUMENT_DRAFT', 'APPROVED', X'01', 'h', ?, ?)`,
      )
      .run(approval, t.clock.now(), t.clock.now() + 1800);
    const start = t.clock.now();
    for (let n = 0; n < 5; n++) {
      audit().write({
        actor: "USER",
        channel: "HTTP",
        action: n % 2 === 0 ? "DRAFT_CREATED" : "EVENT_CREATED",
        result: n === 4 ? "FAILED" : "SUCCEEDED",
        ...(n === 4 ? { reasonCode: "STALE_APPROVAL" } : {}),
        ...(n === 2 ? { approvalId: `APR_${approval}` } : {}),
        targetType: "DRAFT",
        targetId: `DRF_${n}`,
      });
      t.clock.value += 60;
    }
    const ids = async (q: string) => (await list(q)).body.items.map((i: { target: { id: string } }) => i.target.id);

    expect(await ids("?action=DRAFT_CREATED")).toEqual(["DRF_4", "DRF_2", "DRF_0"]);
    expect(await ids("?result=FAILED")).toEqual(["DRF_4"]);
    expect(await ids(`?approvalId=APR_${approval}`)).toEqual(["DRF_2"]);
    expect(await ids("?targetId=DRF_3")).toEqual(["DRF_3"]);
    expect(await ids(`?from=${iso(start + 60)}&to=${iso(start + 180)}`)).toEqual(["DRF_3", "DRF_2", "DRF_1"]);
    expect(await ids(`?approvalId=APR_${randomUUID()}`)).toEqual([]);

    const first = await list("?limit=2");
    expect(first.body.items.map((i: { target: { id: string } }) => i.target.id)).toEqual(["DRF_4", "DRF_3"]);
    const second = await list(`?limit=2&cursor=${first.body.nextCursor}`);
    expect(second.body.items.map((i: { target: { id: string } }) => i.target.id)).toEqual(["DRF_2", "DRF_1"]);
    const third = await list(`?limit=2&cursor=${second.body.nextCursor}`);
    expect(third.body.items.map((i: { target: { id: string } }) => i.target.id)).toEqual(["DRF_0"]);
    expect(third.body.nextCursor).toBeNull();
    expect((await list(`?limit=2&result=FAILED&cursor=${first.body.nextCursor}`)).status).toBe(400);

    const failed = (await list("?result=FAILED")).body.items[0];
    expect(failed).toEqual(expect.objectContaining({ reasonCode: "STALE_APPROVAL", message: expect.any(String) }));
    const withApproval = (await list(`?approvalId=APR_${approval}`)).body.items[0];
    expect(withApproval.approvalId).toBe(`APR_${approval}`);
  });

  it("직접 입력 항목은 '직접 입력'으로만 보여준다", async () => {
    t.unlock();
    audit().write({
      actor: "AI_TOOL",
      channel: "MCP",
      action: "TOOL_CALL",
      result: "SUCCEEDED",
      usedFields: ["NAME", `CUSTOM:${randomUUID()}`],
    });
    const res = await list();
    expect(res.body.items[0].usedFields).toEqual(["이름", "직접 입력"]);
  });

  it("기록 수정·삭제 SQL이 거부된다", () => {
    t.unlock();
    audit().write({ actor: "USER", channel: "HTTP", action: "AI_TRANSFER", result: "SUCCEEDED" });
    expect(() => t.db.conn.prepare("UPDATE audit_logs SET result = 'FAILED'").run()).toThrow(/append-only/);
    expect(() => t.db.conn.prepare("DELETE FROM audit_logs").run()).toThrow(/append-only/);
  });
});
