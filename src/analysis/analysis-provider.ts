/**
 * 외부 AI 제공자. 기반 작업에서는 형태만 둔다 (03 보완점 W-01).
 * 실제 구현과 AnalysisRequest의 상세 구조는 C-03·C-04에서 정한다.
 * A-01의 ai.configured는 이 클래스가 DI에 등록되어 있는지로 판단한다.
 */
export type AnalysisRequest = Record<string, unknown>;

export abstract class AnalysisProvider {
  abstract readonly name: string;
  abstract readonly model: string;
  abstract analyze(req: AnalysisRequest, signal: AbortSignal): Promise<unknown>;
}
