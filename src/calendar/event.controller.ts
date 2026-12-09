import { Controller, Get, Inject, Query } from "@nestjs/common";
import { FindEventsQuery } from "./dto/find-events.query.js";
import { EventService } from "./event.service.js";
import type { EventListResponse } from "./responses.js";

@Controller()
export class EventController {
  constructor(@Inject(EventService) private readonly events: EventService) {}

  /** H-02 로컬 일정 조회 */
  @Get("calendar/events")
  find(@Query() q: FindEventsQuery): EventListResponse {
    return this.events.find(q);
  }
}
