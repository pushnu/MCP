import { randomUUID } from "node:crypto";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { demoAiResult, startAnalysis, waitForAnalysis } from "./support/analysis.js";
import { FakeAnalysisProvider, fakeAiModule } from "./support/fake-ai.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

describe("C-05 분석 결과 조회", () => {
  let t: TestApp;
  let ai: FakeAnalysisProvider;

  beforeEach(async () => {
    ai = new FakeAnalysisProvider();
    ai.analyze.mockResolvedValue(demoAiResult());
    t = await createTestApp({ imports: [fakeAiModule(ai)] });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const get = (id: string) => request(t.app.getHttpServer()).get(`/api/analyses/${id}`).set(AUTH);
  const sourceHash = async (sourceId: string) =>
    (await request(t.app.getHttpServer()).get(`/api/sources/${sourceId}`).set(AUTH)).body.contentHash as string;
  const empty = {
    summary: null,
    infoRequirements: [],
    documentRequirements: [],
    eventCandidates: [],
    uncertainties: [],
  };

  it("SUCCEEDED 응답 구조가 명세와 같다", async () => {
    const tpl = t.db.conn
      .prepare(
        "INSERT INTO form_templates(code, version, title) VALUES ('ROBY_FORM', 1, '참가자 정보 확인서') RETURNING id",
      )
      .get() as { id: number };
    const createdAt = t.clock.now();
    // AI가 8초 걸린 것으로 한다.
    ai.analyze.mockImplementation(async () => {
      t.clock.value += 8;
      return demoAiResult();
    });
    const { sourceId, analysisId } = await startAnalysis(t);
    await waitForAnalysis(t, analysisId);
    const res = await get(analysisId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      analysisId,
      status: "SUCCEEDED",
      sourceId,
      sourceContentHash: await sourceHash(sourceId),
      summary: "직무교육 참가 확인서와 사전 과제를 12/4 18시까지 제출",
      infoRequirements: [
        {
          requirementId: "REQ001",
          key: "NAME",
          label: "이름",
          required: true,
          evidence: { blockId: "B02", quote: "이름" },
        },
        {
          requirementId: "REQ002",
          key: "PHONE",
          label: "연락처",
          required: true,
          evidence: { blockId: "B02", quote: "연락처" },
        },
      ],
      documentRequirements: [
        {
          requirementId: "REQ003",
          name: "참가자 정보 확인서",
          docType: "TEMPLATE_FORM",
          required: true,
          templateId: `TPL_${tpl.id}`,
          evidence: { blockId: "B02", quote: "참가자 정보 확인서" },
        },
        {
          requirementId: "REQ004",
          name: "사전 과제 파일",
          docType: "ASSIGNMENT",
          required: true,
          templateId: null,
          evidence: { blockId: "B02", quote: "사전 과제 파일" },
        },
      ],
      eventCandidates: [
        {
          candidateId: expect.stringMatching(/^CND_[0-9a-f-]{36}$/),
          kind: "DEADLINE",
          title: "직무교육 서류 제출 마감",
          start: "2026-12-04T18:00:00+09:00",
          end: null,
          needsConfirmation: false,
        },
        {
          candidateId: expect.stringMatching(/^CND_[0-9a-f-]{36}$/),
          kind: "EVENT",
          title: "직무교육",
          start: "2026-12-05T14:00:00+09:00",
          end: "2026-12-05T17:00:00+09:00",
          needsConfirmation: false,
        },
      ],
      uncertainties: [{ target: "교육 장소", reason: "장소가 적혀 있지 않습니다." }],
      error: null,
      createdAt: iso(createdAt),
      completedAt: iso(createdAt + 8),
    });
  });

  it("시각이 없는 후보는 start·end가 null이고 확인 필요", async () => {
    const result = demoAiResult();
    result.events[1]!.startTime = null as unknown as string;
    ai.analyze.mockResolvedValue(result);
    const { analysisId } = await startAnalysis(t);
    await waitForAnalysis(t, analysisId);
    const res = await get(analysisId);
    expect(res.body.eventCandidates[1]).toMatchObject({ start: null, end: null, needsConfirmation: true });
  });

  it("FAILED는 200에 error를 채우고 나머지는 비운다", async () => {
    ai.analyze.mockRejectedValue(new Error("down"));
    const { sourceId, analysisId } = await startAnalysis(t);
    await waitForAnalysis(t, analysisId);
    const res = await get(analysisId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      analysisId,
      status: "FAILED",
      sourceId,
      sourceContentHash: await sourceHash(sourceId),
      ...empty,
      error: { code: "AI_PROVIDER_ERROR", message: expect.any(String) },
      createdAt: expect.any(String),
      completedAt: expect.any(String),
    });
  });

  it("PROCESSING·QUEUED는 결과 없이 상태만 준다", async () => {
    let release!: (v: unknown) => void;
    ai.analyze.mockReturnValue(new Promise((r) => (release = r)));
    const { sourceId, analysisId } = await startAnalysis(t);
    for (let i = 0; i < 100 && ai.analyze.mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    const processing = await get(analysisId);
    expect(processing.body).toEqual({
      analysisId,
      status: "PROCESSING",
      sourceId,
      sourceContentHash: await sourceHash(sourceId),
      ...empty,
      error: null,
      createdAt: expect.any(String),
      completedAt: null,
    });

    // 실행기가 하나씩 돌므로 다음 분석은 앞 분석이 끝날 때까지 QUEUED다.
    const second = await startAnalysis(t, "다른 안내\n\n마감은 금요일");
    const queued = await get(second.analysisId);
    expect(queued.body).toMatchObject({ status: "QUEUED", ...empty, error: null, completedAt: null });
    release(demoAiResult());
    await waitForAnalysis(t, second.analysisId);
  });

  it("G-05로 제목을 고치면 여기 요약에도 고친 제목이 나온다", async () => {
    const { analysisId } = await startAnalysis(t);
    await waitForAnalysis(t, analysisId);
    // G-05가 아직 없어 같은 방식(새 revision의 AAD로 다시 암호화)으로 직접 고친다.
    const row = t.db.conn
      .prepare("SELECT id, public_id, payload_ciphertext FROM event_candidates WHERE kind = 'EVENT'")
      .get() as { id: number; public_id: string; payload_ciphertext: Buffer };
    const crypto = t.app.get(FieldCrypto);
    const envelope = crypto.openJson<{ title: string }>(
      row.payload_ciphertext,
      `event_candidates|${row.public_id}|1|payload`,
    );
    t.db.conn
      .prepare("UPDATE event_candidates SET revision = 2, payload_ciphertext = ? WHERE id = ?")
      .run(
        crypto.sealJson({ ...envelope, title: "직무교육 (3층)" }, `event_candidates|${row.public_id}|2|payload`),
        row.id,
      );
    const res = await get(analysisId);
    expect(res.body.eventCandidates.map((c: { title: string }) => c.title)).toEqual([
      "직무교육 서류 제출 마감",
      "직무교육 (3층)",
    ]);
  });

  it("다시 분석해 같은 후보가 이미 있어도 그 후보를 보여 준다", async () => {
    const first = await startAnalysis(t);
    await waitForAnalysis(t, first.analysisId);
    const second = await startAnalysis(t);
    await waitForAnalysis(t, second.analysisId);
    const [a, b] = await Promise.all([get(first.analysisId), get(second.analysisId)]);
    expect(b.body.eventCandidates).toEqual(a.body.eventCandidates);
  });

  it("결과 암호문을 바꾸면 422", async () => {
    const one = await startAnalysis(t);
    const two = await startAnalysis(t, "다른 안내\n\n마감은 금요일");
    await waitForAnalysis(t, two.analysisId);
    const rows = t.db.conn
      .prepare("SELECT id, result_ciphertext FROM analyses WHERE public_id IN (?, ?) ORDER BY id")
      .all(one.analysisId.slice(4), two.analysisId.slice(4)) as { id: number; result_ciphertext: Buffer }[];
    t.db.conn
      .prepare("UPDATE analyses SET result_ciphertext = ? WHERE id = ?")
      .run(rows[1]!.result_ciphertext, rows[0]!.id);
    const res = await get(one.analysisId);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INTEGRITY_FAILED");
  });

  it("없는 분석은 404", async () => {
    expect((await get(`ANL_${randomUUID()}`)).status).toBe(404);
    expect((await get("SRC_1")).status).toBe(404);
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const { analysisId } = await startAnalysis(t);
    await waitForAnalysis(t, analysisId);
    const res = await request(t.app.getHttpServer()).get(`/api/analyses/${analysisId}?full=1`).set(AUTH);
    expect(res.status).toBe(400);
  });

  it("잠금 중이면 423", async () => {
    const { analysisId } = await startAnalysis(t);
    await waitForAnalysis(t, analysisId);
    t.keys.close();
    expect((await get(analysisId)).status).toBe(423);
  });

  it("세션 토큰이 없으면 401", async () => {
    expect((await request(t.app.getHttpServer()).get(`/api/analyses/ANL_${randomUUID()}`)).status).toBe(401);
  });
});
