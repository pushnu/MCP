import { Controller, Get, Inject, Param, Query } from "@nestjs/common";
import { CandidateService } from "./candidate.service.js";
import { FindCandidatesQuery } from "./dto/find-candidates.query.js";
import { CandidateQuery } from "./dto/candidate.query.js";
import type { CandidateDetailResponse, CandidateListResponse } from "./responses.js";

@Controller()
export class CandidateController {
  constructor(@Inject(CandidateService) private readonly candidates: CandidateService) {}

  /** G-03 일정 후보 목록 조회 */
  @Get("event-candidates")
  find(@Query() q: FindCandidatesQuery): CandidateListResponse {
    return this.candidates.find(q);
  }

  /** G-04 일정 후보 상세 조회 */
  @Get("event-candidates/:candidateId")
  get(@Param("candidateId") candidateId: string, @Query() _query: CandidateQuery): CandidateDetailResponse {
    return this.candidates.get(candidateId);
  }
}
