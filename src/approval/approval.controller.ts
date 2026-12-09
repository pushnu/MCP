import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApprovalService } from "./approval.service.js";
import { ApprovalQuery } from "./dto/approval.query.js";
import { CreateApprovalDto } from "./dto/create-approval.dto.js";
import { DecideApprovalDto } from "./dto/decide-approval.dto.js";
import type { ApprovalDetailResponse, ApprovalResponse, DecisionResponse } from "./responses.js";

/** 신뢰 UI 전용. MCP 도구 목록에 넣지 않는다. */
@Controller()
export class ApprovalController {
  constructor(@Inject(ApprovalService) private readonly approvals: ApprovalService) {}

  /** E-01 승인 요청 만들기 */
  @Post("approvals")
  create(@Body() dto: CreateApprovalDto, @Query() _query: ApprovalQuery): ApprovalResponse {
    return this.approvals.create(dto);
  }

  /** E-02 승인 상세 조회 */
  @Get("approvals/:approvalId")
  get(@Param("approvalId") approvalId: string, @Query() _query: ApprovalQuery): ApprovalDetailResponse {
    return this.approvals.get(approvalId);
  }

  /** E-03 승인·거절 결정 */
  @Post("approvals/:approvalId/decision")
  @HttpCode(200)
  decide(
    @Param("approvalId") approvalId: string,
    @Body() dto: DecideApprovalDto,
    @Query() _query: ApprovalQuery,
  ): DecisionResponse {
    return this.approvals.decide(approvalId, dto);
  }
}
