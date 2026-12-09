/**
 * 외부 AI 제공자. 기반 작업에서는 형태만 둔다 (03 보완점 W-01).
 * C-04는 analyze의 결과를 validateAnalysisResult로 검증한다. 응답 구조는 tasks/C-04.md 처리 순서 4번이다.
 * A-01의 ai.configured는 이 클래스가 DI에 등록되어 있는지로 판단한다.
 */
export interface AnalysisRequest {
  /** C-03에서 저장한 전송 JSON 바이트 그대로. 다시 만들지 않는다. */
  payload: Buffer;
}

export abstract class AnalysisProvider {
  abstract readonly name: string;
  abstract readonly model: string;
  abstract analyze(req: AnalysisRequest, signal: AbortSignal): Promise<unknown>;
}
