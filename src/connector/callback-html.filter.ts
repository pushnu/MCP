import { ArgumentsHost, Catch, ExceptionFilter, Logger } from "@nestjs/common";
import type { Response } from "express";
import { ApiError } from "../common/api-error.js";

/** 고정 문구만 쓴다. 쿼리 값·토큰·예외 메시지를 넣지 않는다. */
const MESSAGES: Record<string, string> = {
  STATE_MISMATCH: "연결 요청을 확인할 수 없습니다. 앱에서 다시 시도해 주세요.",
  ACCESS_DENIED: "Google 연결이 취소되었습니다. 필요하면 앱에서 다시 시도해 주세요.",
  VALIDATION_ERROR: "연결 요청을 확인할 수 없습니다. 앱에서 다시 시도해 주세요.",
  VAULT_LOCKED: "보관함이 잠겨 있어 연결을 저장하지 못했습니다. 앱에서 잠금을 푼 뒤 다시 연결해 주세요.",
  GOOGLE_TOKEN_EXCHANGE_FAILED: "Google 연결을 마치지 못했습니다. 앱에서 다시 연결해 주세요.",
  INTERNAL_ERROR: "처리하는 중에 문제가 생겼습니다. 앱에서 다시 시도해 주세요.",
};

export const SUCCESS_MESSAGE = "Google 계정이 연결되었습니다. 로비 앱으로 돌아가 주세요.";

/** 브라우저에 보여줄 안내 HTML. 헤더는 캐시·리퍼러를 막는다. */
export function sendCallbackHtml(res: Response, status: number, message: string): void {
  res
    .status(status)
    .set({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'",
      "X-Content-Type-Options": "nosniff",
    })
    .send(
      `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>RObY</title></head><body>${message}</body></html>`,
    );
}

/** F-02 전용: 성공·실패 모두 HTML로 답한다. */
@Catch()
export class CallbackHtmlFilter implements ExceptionFilter {
  private readonly logger = new Logger("GoogleCallback");

  catch(e: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const known = e instanceof ApiError && MESSAGES[e.code] !== undefined;
    const status = known ? (e as ApiError).getStatus() : 500;
    const code = known ? (e as ApiError).code : "INTERNAL_ERROR";
    if (!known) this.logger.error(e instanceof Error ? e.name : "UnknownError");
    sendCallbackHtml(res, status, `${MESSAGES[code]} (${code})`);
  }
}
