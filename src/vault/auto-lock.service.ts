import { Inject, Injectable, OnApplicationShutdown } from "@nestjs/common";
import { Clock } from "../core/clock.js";
import { KeyStore } from "../core/key-store.js";

/**
 * 자동 잠금 예약. 시각이 되면 메모리의 키를 지운다.
 * A-03이 해제 때 다시 예약하고, A-04가 잠금 처리를 더 하면 만료 때 그쪽을 부르도록 바꾼다.
 */
@Injectable()
export class AutoLockService implements OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private due: number | null = null;

  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(KeyStore) private readonly keys: KeyStore,
  ) {}

  /** 예약된 잠금 시각(초 단위 UTC). 예약이 없으면 null */
  get dueAt(): number | null {
    return this.due;
  }

  /** 이전 예약을 지우고 지금부터 minutes분 뒤로 다시 잡는다. 예약한 시각을 돌려준다. */
  schedule(minutes: number): Date {
    this.cancel();
    const due = this.clock.now() + minutes * 60;
    this.due = due;
    this.timer = setTimeout(() => this.expire(), minutes * 60_000);
    // 타이머 때문에 프로세스 종료가 미뤄지지 않게 한다.
    this.timer.unref();
    return new Date(due * 1000);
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
    this.keys.close();
  }
}
