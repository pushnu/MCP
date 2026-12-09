import request from "supertest";
import { AUTH, type TestApp } from "./test-app.js";

/** 시연 메일(가상 인물 김로비) */
export const DEMO_MAIL = [
  "김로비 님, 12월 직무교육 참가를 안내드립니다.",
  "참가자 정보 확인서(이름, 연락처, 이메일)를 작성하고 사전 과제 파일을 함께 제출해 주세요.",
  "제출 마감: 2026년 12월 4일(금) 오후 6시",
  "교육 일시: 2026년 12월 5일(토) 오후 2시~5시 (한국 시간)",
].join("\n\n");

/** 시연 메일에 대한 가짜 AI 응답 */
export const demoAiResult = () => ({
  summary: "직무교육 참가 확인서와 사전 과제를 12/4 18시까지 제출",
  infoRequirements: [
    { key: "NAME", label: "이름", required: true, evidence: { blockId: "B02", quote: "이름" } },
    { key: "PHONE", label: "연락처", required: true, evidence: { blockId: "B02", quote: "연락처" } },
  ],
  documentRequirements: [
    {
      name: "참가자 정보 확인서",
      docType: "TEMPLATE_FORM",
      required: true,
      evidence: { blockId: "B02", quote: "참가자 정보 확인서" },
    },
    {
      name: "사전 과제 파일",
      docType: "ASSIGNMENT",
      required: true,
      evidence: { blockId: "B02", quote: "사전 과제 파일" },
    },
  ],
  events: [
    {
      kind: "DEADLINE",
      change: "NEW",
      title: "직무교육 서류 제출 마감",
      date: "2026-12-04",
      startTime: "18:00",
      endTime: null,
      timeZone: null,
      previousDate: null,
      previousStartTime: null,
      location: null,
      timeText: "2026년 12월 4일(금) 오후 6시",
      evidence: { blockId: "B03", quote: "제출 마감: 2026년 12월 4일(금) 오후 6시" },
    },
    {
      kind: "EVENT",
      change: "NEW",
      title: "직무교육",
      date: "2026-12-05",
      startTime: "14:00",
      endTime: "17:00",
      timeZone: "Asia/Seoul",
      previousDate: null,
      previousStartTime: null,
      location: null,
      timeText: "2026년 12월 5일(토) 오후 2시~5시",
      evidence: { blockId: "B04", quote: "교육 일시: 2026년 12월 5일(토) 오후 2시~5시" },
    },
  ],
  uncertainties: [{ target: "교육 장소", reason: "장소가 적혀 있지 않습니다." }],
});

/** 출처 등록 → 미리보기 → 분석 접수까지 하고 analysisId를 돌려준다. */
export async function startAnalysis(t: TestApp, text = DEMO_MAIL): Promise<{ sourceId: string; analysisId: string }> {
  const http = () => request(t.app.getHttpServer());
  const src = await http()
    .post("/api/sources")
    .set(AUTH)
    .send({ sourceType: "MAIL_TEXT", title: "직무교육 안내", text });
  if (src.status !== 201 && src.status !== 200) throw new Error(`source ${src.status}`);
  const sourceId = src.body.sourceId as string;
  const prv = await http()
    .post(`/api/sources/${sourceId}/analysis-preview`)
    .set(AUTH)
    .send({ purposes: ["REQUIREMENTS", "EVENTS"] });
  if (prv.status !== 200) throw new Error(`preview ${prv.status}`);
  const anl = await http()
    .post("/api/analyses")
    .set(AUTH)
    .send({ sourceId, previewId: prv.body.previewId, payloadHash: prv.body.payloadHash, confirmTransfer: true });
  if (anl.status !== 202) throw new Error(`analysis ${anl.status}`);
  return { sourceId, analysisId: anl.body.analysisId as string };
}

/** 분석이 SUCCEEDED·FAILED가 될 때까지 기다린다. */
export async function waitForAnalysis(t: TestApp, analysisId: string): Promise<string> {
  for (let i = 0; i < 400; i++) {
    const row = t.db.conn.prepare("SELECT status FROM analyses WHERE public_id = ?").get(analysisId.slice(4)) as {
      status: string;
    };
    if (row.status === "SUCCEEDED" || row.status === "FAILED") return row.status;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("analysis did not finish");
}
