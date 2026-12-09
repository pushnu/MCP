import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { AnalysisService } from "./analysis.service.js";
import { AnalysisQuery } from "./dto/analysis.query.js";
import { CreateAnalysisDto } from "./dto/create-analysis.dto.js";
import type { AnalysisResponse, CreateAnalysisResponse } from "./responses.js";

@Controller()
export class AnalysisController {
  constructor(@Inject(AnalysisService) private readonly analyses: AnalysisService) {}

  /** C-04 요청 분석 실행 */
  @Post("analyses")
  @HttpCode(202)
  create(@Body() dto: CreateAnalysisDto, @Query() _query: AnalysisQuery): CreateAnalysisResponse {
    return this.analyses.enqueue(dto);
  }

  /** C-05 분석 결과 조회 */
  @Get("analyses/:analysisId")
  get(@Param("analysisId") analysisId: string, @Query() _query: AnalysisQuery): AnalysisResponse {
    return this.analyses.get(analysisId);
  }
}
