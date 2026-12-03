import { Controller, Get, Inject, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { StatusQuery } from "./dto/status.query.js";
import type { StatusResponse } from "./responses.js";
import { SystemService } from "./system.service.js";

@Controller()
export class SystemController {
  constructor(@Inject(SystemService) private readonly system: SystemService) {}

  /** A-01 앱 상태 조회 */
  @Get("system/status")
  @AllowLocked()
  getStatus(@Query() _query: StatusQuery): StatusResponse {
    return this.system.getStatus();
  }
}
