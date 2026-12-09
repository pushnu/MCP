import { Controller, Get, Inject, Query } from "@nestjs/common";
import { CandidateService } from "./candidate.service.js";
import { FindCandidatesQuery } from "./dto/find-candidates.query.js";
import type { CandidateListResponse } from "./responses.js";

@Controller()
export class CandidateController {
  constructor(@Inject(CandidateService) private readonly candidates: CandidateService) {}

  /** G-03 일정 후보 목록 조회 */
  @Get("event-candidates")
  find(@Query() q: FindCandidatesQuery): CandidateListResponse {
    return this.candidates.find(q);
  }
}
