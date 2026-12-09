import { Controller, Get, Inject, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { ConnectorService } from "./connector.service.js";
import { ConnectorQuery } from "./dto/connector.query.js";
import type { ConnectorListResponse } from "./responses.js";

@Controller()
export class ConnectorController {
  constructor(@Inject(ConnectorService) private readonly connectors: ConnectorService) {}

  /** F-03 연결 상태 조회. 잠금 중에도 답한다(이메일 없이). */
  @Get("connectors")
  @AllowLocked()
  list(@Query() _query: ConnectorQuery): ConnectorListResponse {
    return this.connectors.list();
  }
}
