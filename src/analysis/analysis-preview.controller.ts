import { Body, Controller, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { AnalysisPreviewService } from "./analysis-preview.service.js";
import { AnalysisQuery } from "./dto/analysis.query.js";
import { CreatePreviewDto } from "./dto/create-preview.dto.js";
import type { PreviewResponse } from "./responses.js";

@Controller()
export class AnalysisPreviewController {
  constructor(@Inject(AnalysisPreviewService) private readonly previews: AnalysisPreviewService) {}

  /** C-03 외부 AI 전송 내용 미리보기 */
  @Post("sources/:sourceId/analysis-preview")
  @HttpCode(200)
  create(
    @Param("sourceId") sourceId: string,
    @Body() dto: CreatePreviewDto,
    @Query() _query: AnalysisQuery,
  ): PreviewResponse {
    return this.previews.create(sourceId, dto);
  }
}
