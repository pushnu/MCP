import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { NotificationService } from "./notification.service.js";

/** 1분마다 알림 조건을 다시 본다. 잠금 해제 때는 VaultService가 refresh를 부른다. */
export const REFRESH_INTERVAL_MS = 60_000;

@Injectable()
export class NotificationScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;

  constructor(@Inject(NotificationService) private readonly notifications: NotificationService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.notifications.refresh(), REFRESH_INTERVAL_MS);
    // 이 타이머 때문에 프로세스가 끝나지 않는 일이 없게 한다.
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
