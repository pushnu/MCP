import { randomBytes } from "node:crypto";
import { Clock } from "../core/clock.js";
import { KeyStore } from "../core/key-store.js";
import { AutoLockService } from "./auto-lock.service.js";

class FixedClock extends Clock {
  value = 1_796_000_000;

  override now(): number {
    return this.value;
  }
}

describe("AutoLockService", () => {
  let clock: FixedClock;
  let keys: KeyStore;
  let autoLock: AutoLockService;

  beforeEach(() => {
    vi.useFakeTimers();
    clock = new FixedClock();
    keys = new KeyStore();
    keys.open(randomBytes(32));
    autoLock = new AutoLockService(clock, keys);
  });
  afterEach(() => {
    autoLock.cancel();
    vi.useRealTimers();
  });

  it("예약하면 지금부터 minutes분 뒤 시각을 돌려준다", () => {
    expect(autoLock.dueAt).toBeNull();
    const at = autoLock.schedule(30);
    expect(at.getTime()).toBe((clock.value + 1800) * 1000);
    expect(autoLock.dueAt).toBe(clock.value + 1800);
  });

  it("시각이 되면 메모리의 키를 지운다", () => {
    autoLock.schedule(30);
    vi.advanceTimersByTime(30 * 60_000 - 1);
    expect(keys.unlocked).toBe(true);
    vi.advanceTimersByTime(1);
    expect(keys.unlocked).toBe(false);
    expect(autoLock.dueAt).toBeNull();
  });

  it("다시 예약하면 이전 예약은 사라진다", () => {
    autoLock.schedule(1);
    autoLock.schedule(30);
    vi.advanceTimersByTime(60_000);
    expect(keys.unlocked).toBe(true);
    vi.advanceTimersByTime(29 * 60_000);
    expect(keys.unlocked).toBe(false);
  });

  it("취소하거나 앱이 종료되면 예약이 사라진다", () => {
    autoLock.schedule(1);
    autoLock.cancel();
    expect(autoLock.dueAt).toBeNull();
    autoLock.schedule(1);
    autoLock.onApplicationShutdown();
    expect(autoLock.dueAt).toBeNull();
    vi.advanceTimersByTime(10 * 60_000);
    expect(keys.unlocked).toBe(true);
  });
});
