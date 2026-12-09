import { Body, Controller, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { AnalysisService } from "./analysis.service.js";
import { AnalysisQuery } from "./dto/analysis.query.js";
import { CreateAnalysisDto } from "./dto/create-analysis.dto.js";
import type { CreateAnalysisResponse } from "./responses.js";

@Controller()
export class AnalysisController {
  constructor(@Inject(AnalysisService) private readonly analyses: AnalysisService) {}

  /** C-04 요청 분석 실행 */
  @Post("analyses")
  @HttpCode(202)
  create(@Body() dto: CreateAnalysisDto, @Query() _query: AnalysisQuery): CreateAnalysisResponse {
    return this.analyses.enqueue(dto);
  }
}
