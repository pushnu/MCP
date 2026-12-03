import { Global, Module } from "@nestjs/common";
import { NotificationService } from "./notification.service.js";

/** I-01·I-02를 구현할 때 Controller와 스케줄러를 여기에 더한다. */
@Global()
@Module({
  providers: [NotificationService],
  exports: [NotificationService],
})
export class NotificationModule {}
