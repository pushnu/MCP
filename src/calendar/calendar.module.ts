import { Module } from "@nestjs/common";
import { AnalysisModule } from "../analysis/analysis.module.js";
import { CalendarCheckService } from "./calendar-check.service.js";
import { CandidateController } from "./candidate.controller.js";
import { CandidateRepository } from "./candidate.repository.js";
import { CandidateService } from "./candidate.service.js";
import { EventController } from "./event.controller.js";
import { EventExecutionService } from "./event-execution.service.js";
import { EventRepository } from "./event.repository.js";
import { EventService } from "./event.service.js";

/** 일정 후보(G-03~G-07)와 일정(H-01~H-04). 후보 저장은 수집 쪽(AnalysisModule의 CandidateIngestService)이 한다. */
@Module({
  imports: [AnalysisModule],
  controllers: [CandidateController, EventController],
  providers: [
    CalendarCheckService,
    CandidateService,
    CandidateRepository,
    EventService,
    EventRepository,
    EventExecutionService,
  ],
  exports: [CalendarCheckService, CandidateService, EventService],
})
export class CalendarModule {}
