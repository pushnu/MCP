import { Inject, Injectable, Logger, OnApplicationShutdown } from "@nestjs/common";
import { Clock } from "../core/clock.js";

/**
 * 자동 잠금 예약. 시각이 되면 onExpire로 등록된 잠금 처리(A-04와 같은 경로)를 부른다.
 * 등록된 처리가 없으면 아무 일도 하지 않는다.
 */
@Injectable()
export class AutoLockService implements OnApplicationShutdown {
  private readonly logger = new Logger("AutoLock");
  private timer: NodeJS.Timeout | null = null;
  private due: number | null = null;
  private minutes: number | null = null;
  private handler: (() => Promise<unknown>) | null = null;

  constructor(@Inject(Clock) private readonly clock: Clock) {}

  /** 만료 때 부를 처리. VaultService가 시작할 때 등록한다. */
  onExpire(handler: () => Promise<unknown>): void {
    this.handler = handler;
  }

  /** 예약된 잠금 시각(초 단위 UTC). 예약이 없으면 null */
  get dueAt(): number | null {
    return this.due;
  }

  /** 이전 예약을 지우고 지금부터 minutes분 뒤로 다시 잡는다. 예약한 시각을 돌려준다. */
  schedule(minutes: number): Date {
    this.cancel();
    this.minutes = minutes;
    const due = this.clock.now() + minutes * 60;
    this.due = due;
    this.timer = setTimeout(() => this.expire(), minutes * 60_000);
    // 타이머 때문에 프로세스 종료가 미뤄지지 않게 한다.
    this.timer.unref();
    return new Date(due * 1000);
  }

  /** 예약이 있으면 지금부터 처음 예약한 분 수 뒤로 다시 잡는다(마지막 사용 기준). 없으면 아무 일도 하지 않는다. */
  extend(): void {
    if (this.due === null || this.minutes === null) return;
    this.schedule(this.minutes);
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.due = null;
  }

  onApplicationShutdown(): void {
    this.cancel();
  }

  private expire(): void {
    this.timer = null;
    this.due = null;
    this.handler?.().catch((e: unknown) => {
      // 예외 메시지에는 개인정보가 섞일 수 있어 이름만 남긴다.
      this.logger.error(`auto lock failed: ${e instanceof Error ? e.name : "UnknownError"}`);
    });
  }
}
