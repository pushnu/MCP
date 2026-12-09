import { Module } from "@nestjs/common";
import { CandidateController } from "./candidate.controller.js";
import { CandidateRepository } from "./candidate.repository.js";
import { CandidateService } from "./candidate.service.js";

/** 일정 후보(G-03~G-06)와 일정(H-01~H-04). 후보 저장은 수집 쪽(AnalysisModule의 CandidateIngestService)이 한다. */
@Module({
  controllers: [CandidateController],
  providers: [CandidateService, CandidateRepository],
  exports: [CandidateService],
})
export class CalendarModule {}
