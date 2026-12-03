import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from "@nestjs/common";
import type { Response } from "express";
import { ApiError } from "./api-error.js";

const BY_STATUS: Record<number, [string, string]> = {
  400: ["VALIDATION_ERROR", "요청 값을 확인해 주세요."],
  404: ["NOT_FOUND", "요청한 리소스를 찾을 수 없습니다."],
  413: ["FILE_TOO_LARGE", "파일 크기 제한을 초과했습니다."],
  415: ["UNSUPPORTED_FILE_TYPE", "지원하지 않는 파일 형식입니다."],
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("Api");

  catch(e: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof ApiError) {
      res.status(e.getStatus()).json(e.getResponse());
      return;
    }
    const raw = e instanceof HttpException ? e.getStatus() : 500;
    const status = BY_STATUS[raw] ? raw : 500;
    const [code, message] = BY_STATUS[raw] ?? ["INTERNAL_ERROR", "서버 내부 처리 오류입니다."];
    // 예외 메시지에는 개인정보가 섞일 수 있어 예외 이름만 남긴다.
    if (status >= 500) this.logger.error(e instanceof Error ? e.name : "UnknownError");
    res.status(status).json({ error: { code, message } });
  }
}
