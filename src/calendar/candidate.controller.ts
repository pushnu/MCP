import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { CalendarCheckService } from "./calendar-check.service.js";
import { CandidateService } from "./candidate.service.js";
import { FindCandidatesQuery } from "./dto/find-candidates.query.js";
import { CandidateQuery } from "./dto/candidate.query.js";
import { CheckCandidatesDto } from "./dto/check-candidates.dto.js";
import { CreateCandidateDto } from "./dto/create-candidate.dto.js";
import { UpdateCandidateDto } from "./dto/update-candidate.dto.js";
import type {
  CheckResponse,
  CandidateDetailResponse,
  CandidateListResponse,
  UpdateCandidateResponse,
} from "./responses.js";

@Controller()
export class CandidateController {
  constructor(
    @Inject(CandidateService) private readonly candidates: CandidateService,
    @Inject(CalendarCheckService) private readonly checks: CalendarCheckService,
  ) {}

  /** G-03 일정 후보 목록 조회 */
  @Get("event-candidates")
  find(@Query() q: FindCandidatesQuery): CandidateListResponse {
    return this.candidates.find(q);
  }

  /** G-07 일정 후보 직접 만들기 */
  @Post("event-candidates")
  create(@Body() dto: CreateCandidateDto, @Query() _query: CandidateQuery): CandidateDetailResponse {
    return this.candidates.create(dto);
  }

  /** G-06 일정 충돌·중복 확인. "checks"가 :candidateId로 잡히지 않도록 상세보다 먼저 둔다. */
  @Post("event-candidates/checks")
  @HttpCode(200)
  check(@Body() dto: CheckCandidatesDto, @Query() _query: CandidateQuery): CheckResponse {
    return this.checks.check(dto.candidateIds);
  }

  /** G-04 일정 후보 상세 조회 */
  @Get("event-candidates/:candidateId")
  get(@Param("candidateId") candidateId: string, @Query() _query: CandidateQuery): CandidateDetailResponse {
    return this.candidates.get(candidateId);
  }

  /** G-05 일정 후보 수정·제외 */
  @Patch("event-candidates/:candidateId")
  update(
    @Param("candidateId") candidateId: string,
    @Body() dto: UpdateCandidateDto,
    @Query() _query: CandidateQuery,
  ): UpdateCandidateResponse {
    return this.candidates.update(candidateId, dto);
  }
}
