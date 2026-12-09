import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { ConnectorService } from "./connector.service.js";
import { ConnectorBody } from "./dto/connector.body.js";
import { ConnectGoogleDto } from "./dto/connect-google.dto.js";
import { ConnectorQuery } from "./dto/connector.query.js";
import { GoogleOAuthService } from "./google-oauth.service.js";
import type { ConnectorListResponse, ConnectResponse, DisconnectResponse } from "./responses.js";

@Controller()
export class ConnectorController {
  constructor(
    @Inject(ConnectorService) private readonly connectors: ConnectorService,
    @Inject(GoogleOAuthService) private readonly oauth: GoogleOAuthService,
  ) {}

  /** F-03 연결 상태 조회. 잠금 중에도 답한다(이메일 없이). */
  @Get("connectors")
  @AllowLocked()
  list(@Query() _query: ConnectorQuery): ConnectorListResponse {
    return this.connectors.list();
  }

  /** F-01 Google 계정 연결 시작. 기본 브라우저로 열 로그인 주소를 준다. */
  @Post("connectors/google/connect")
  @HttpCode(200)
  connect(@Body() dto: ConnectGoogleDto, @Query() _query: ConnectorQuery): ConnectResponse {
    return this.oauth.start(dto.features);
  }

  /** F-04 Google 연결 해제. 폐기가 실패해도 로컬 토큰은 지운다. */
  @Delete("connectors/google")
  @HttpCode(200)
  disconnectGoogle(@Body() _body: ConnectorBody, @Query() _query: ConnectorQuery): Promise<DisconnectResponse> {
    return this.oauth.disconnect();
  }
}
