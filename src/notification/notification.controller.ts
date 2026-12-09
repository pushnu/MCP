import { Controller, Get, Inject, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { FindNotificationsQuery } from "./dto/find-notifications.query.js";
import { NotificationService } from "./notification.service.js";
import type { NotificationListResponse } from "./responses.js";

@Controller()
export class NotificationController {
  constructor(@Inject(NotificationService) private readonly notifications: NotificationService) {}

  /** I-01 알림 목록 조회. 잠금 중에는 종류별 고정 문구만 준다. */
  @Get("notifications")
  @AllowLocked()
  find(@Query() q: FindNotificationsQuery): NotificationListResponse {
    return this.notifications.find(q);
  }
}
