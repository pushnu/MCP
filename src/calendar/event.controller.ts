import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { CandidateQuery } from "./dto/candidate.query.js";
import { ExecuteCalendarDto } from "./dto/execute-calendar.dto.js";
import { FindEventsQuery } from "./dto/find-events.query.js";
import { EventExecutionService } from "./event-execution.service.js";
import { EventService } from "./event.service.js";
import type { CreateEventsResponse, DeleteEventResponse, EventListResponse, UpdateEventResponse } from "./responses.js";

@Controller()
export class EventController {
  constructor(
    @Inject(EventService) private readonly events: EventService,
    @Inject(EventExecutionService) private readonly executions: EventExecutionService,
  ) {}

  /** H-02 로컬 일정 조회 */
  @Get("calendar/events")
  find(@Query() q: FindEventsQuery): EventListResponse {
    return this.events.find(q);
  }

  /** H-01 승인된 일정 등록. 201(모두 등록)·207(일부)·200(같은 operationId 재요청) */
  @Post("calendar/events")
  create(
    @Body() dto: ExecuteCalendarDto,
    @Query() _query: CandidateQuery,
    @Res({ passthrough: true }) res: Response,
  ): CreateEventsResponse & { alreadyProcessed: boolean } {
    const outcome = this.executions.createFromApproval(dto);
    res.status(outcome.status);
    return outcome.body;
  }

  /** H-03 승인된 일정 수정. 같은 operationId 재요청도 200 */
  @Patch("calendar/events/:eventId")
  update(
    @Param("eventId") eventId: string,
    @Body() dto: ExecuteCalendarDto,
    @Query() _query: CandidateQuery,
  ): UpdateEventResponse & { alreadyProcessed: boolean } {
    return this.executions.updateFromApproval(eventId, dto).body;
  }

  /** H-04 승인된 일정 삭제(소프트 삭제). 같은 operationId 재요청도 200 */
  @Delete("calendar/events/:eventId")
  remove(
    @Param("eventId") eventId: string,
    @Body() dto: ExecuteCalendarDto,
    @Query() _query: CandidateQuery,
  ): DeleteEventResponse & { alreadyProcessed: boolean } {
    return this.executions.deleteFromApproval(eventId, dto).body;
  }
}
