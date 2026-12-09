import { Body, Controller, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { CheckPreparationDto } from "./dto/check-preparation.dto.js";
import { PreparationQuery } from "./dto/preparation.query.js";
import { PreparationService } from "./preparation.service.js";
import type { PreparationResponse } from "./responses.js";

@Controller()
export class PreparationController {
  constructor(@Inject(PreparationService) private readonly preparation: PreparationService) {}

  /** D-02 준비 상태 확인. 알림을 만들 수 있어 POST다. */
  @Post("analyses/:analysisId/preparation")
  @HttpCode(200)
  check(
    @Param("analysisId") analysisId: string,
    @Body() dto: CheckPreparationDto,
    @Query() _query: PreparationQuery,
  ): PreparationResponse {
    return this.preparation.check(analysisId, dto);
  }
}
