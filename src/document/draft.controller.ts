import { Body, Controller, Get, Inject, Param, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { CreateDraftDto } from "./dto/create-draft.dto.js";
import { GetDraftQuery } from "./dto/get-draft.query.js";
import { NoQuery } from "./dto/no-query.js";
import { DraftService } from "./draft.service.js";
import type { CreateDraftResponse, DraftResponse } from "./responses.js";

@Controller()
export class DraftController {
  constructor(@Inject(DraftService) private readonly drafts: DraftService) {}

  /** D-03 서류 초안 생성. 201(생성)·200(같은 operationId 재요청) */
  @Post("drafts")
  create(
    @Body() dto: CreateDraftDto,
    @Query() _query: NoQuery,
    @Res({ passthrough: true }) res: Response,
  ): CreateDraftResponse & { alreadyProcessed: boolean } {
    const outcome = this.drafts.create(dto);
    res.status(outcome.status);
    return outcome.body;
  }

  /** D-04 초안 조회 */
  @Get("drafts/:draftId")
  get(@Param("draftId") draftId: string, @Query() q: GetDraftQuery): DraftResponse {
    return this.drafts.get(draftId, q.reveal);
  }
}
