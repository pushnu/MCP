import { Global, Module } from "@nestjs/common";
import { NotificationController } from "./notification.controller.js";
import { NotificationRepository } from "./notification.repository.js";
import { NotificationScheduler } from "./notification.scheduler.js";
import { NotificationService } from "./notification.service.js";

/** 다른 모듈이 알림을 열고 닫으므로 전역으로 둔다. I-02(읽음 처리)는 여기에 더한다. */
@Global()
@Module({
  controllers: [NotificationController],
  providers: [NotificationService, NotificationRepository, NotificationScheduler],
  exports: [NotificationService],
})
export class NotificationModule {}
