/**
 * Google REST API 읽기(GET) 호출. 시험에서는 가짜로 바꾼다(실제 네트워크 금지).
 * 실패하면 GoogleHttpError(상태 코드만)를 던진다. 응답 본문·토큰은 예외에 넣지 않는다.
 */
export abstract class GoogleApi {
  abstract get(url: string, accessToken: string, signal: AbortSignal): Promise<unknown>;
}
