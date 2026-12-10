import { ApiError } from "../common/api-error.js";
import { GoogleHttpError } from "../connector/google-auth.api.js";

/** Gmail 호출 실패를 명세 코드로 바꾼다. Google 오류 원문은 응답에 넣지 않는다. */
export function gmailError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof GoogleHttpError && e.status === 429) {
    return new ApiError(429, "RATE_LIMITED", "Gmail 요청이 많습니다. 잠시 뒤 다시 시도해 주세요.");
  }
  if (e instanceof GoogleHttpError && e.apiDisabled) {
    return new ApiError(
      502,
      "GMAIL_API_ERROR",
      "Google Cloud 프로젝트에서 Gmail API가 꺼져 있습니다. API 및 서비스 → 라이브러리에서 Gmail API를 사용으로 바꿔 주세요.",
    );
  }
  return new ApiError(502, "GMAIL_API_ERROR", "Gmail에서 응답을 받지 못했습니다.");
}
