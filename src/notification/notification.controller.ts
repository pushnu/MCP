import { Body, Controller, Get, Inject, Param, Patch, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { FindNotificationsQuery } from "./dto/find-notifications.query.js";
import { NotificationQuery } from "./dto/notification.query.js";
import { UpdateNotificationDto } from "./dto/update-notification.dto.js";
import { NotificationService } from "./notification.service.js";
import type { NotificationListResponse, UpdateNotificationResponse } from "./responses.js";

@Controller()
export class NotificationController {
  constructor(@Inject(NotificationService) private readonly notifications: NotificationService) {}

  /** I-01 알림 목록 조회. 잠금 중에는 종류별 고정 문구만 준다. */
  @Get("notifications")
  @AllowLocked()
  find(@Query() q: FindNotificationsQuery): NotificationListResponse {
    return this.notifications.find(q);
  }

  /** I-02 알림 읽음 처리. 읽음 상태만 바꾸고 암호문을 열지 않는다. */
  @Patch("notifications/:notificationId")
  @AllowLocked()
  update(
    @Param("notificationId") notificationId: string,
    @Body() dto: UpdateNotificationDto,
    @Query() _query: NotificationQuery,
  ): UpdateNotificationResponse {
    return this.notifications.setStatus(notificationId, dto.status);
  }
}
