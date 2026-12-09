import { Controller, Get, Inject, Query } from "@nestjs/common";
import { AuditService } from "./audit.service.js";
import { FindAuditLogsQuery } from "./dto/find-audit-logs.query.js";
import type { AuditLogListResponse } from "./responses.js";

@Controller()
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  /** I-03 실행 기록 조회. 기록은 추가만 하고 수정·삭제 API는 두지 않는다. */
  @Get("audit-logs")
  find(@Query() q: FindAuditLogsQuery): AuditLogListResponse {
    return this.audit.find(q);
  }
}
