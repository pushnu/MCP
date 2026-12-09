import { ApiError } from "../common/api-error.js";
import { GoogleHttpError } from "../connector/google-auth.api.js";

/** Gmail 호출 실패를 명세 코드로 바꾼다. Google 오류 원문은 응답에 넣지 않는다. */
export function gmailError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof GoogleHttpError && e.status === 429) {
    return new ApiError(429, "RATE_LIMITED", "Gmail 요청이 많습니다. 잠시 뒤 다시 시도해 주세요.");
  }
  return new ApiError(502, "GMAIL_API_ERROR", "Gmail에서 응답을 받지 못했습니다.");
}
