import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res, StreamableFile } from "@nestjs/common";
import type { Response } from "express";
import { CreateDraftDto } from "./dto/create-draft.dto.js";
import { ExportDraftDto } from "./dto/export-draft.dto.js";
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

  /** D-05 초안 DOCX 내보내기. 파일 이름은 filename*=UTF-8''로 인코딩한다. */
  @Post("drafts/:draftId/export")
  @HttpCode(200)
  export(
    @Param("draftId") draftId: string,
    @Body() dto: ExportDraftDto,
    @Query() _query: NoQuery,
    @Res({ passthrough: true }) res: Response,
  ): StreamableFile {
    const { file, fileName } = this.drafts.export(draftId, dto);
    res.setHeader("Content-Type", DOCX_TYPE);
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeRfc5987(fileName)}`);
    res.setHeader("Cache-Control", "no-store");
    return new StreamableFile(file);
  }
}

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** RFC 5987: encodeURIComponent에 더해 ' ( ) * 도 인코딩한다. */
const encodeRfc5987 = (s: string): string =>
  encodeURIComponent(s).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
