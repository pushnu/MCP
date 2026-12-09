import { Clock } from "../core/clock.js";
import { AutoLockService } from "./auto-lock.service.js";

class FixedClock extends Clock {
  value = 1_796_000_000;

  override now(): number {
    return this.value;
  }
}

describe("AutoLockService", () => {
  let clock: FixedClock;
  let autoLock: AutoLockService;
  let handler: ReturnType<typeof vi.fn<() => Promise<unknown>>>;

  beforeEach(() => {
    vi.useFakeTimers();
    clock = new FixedClock();
    autoLock = new AutoLockService(clock);
    handler = vi.fn(() => Promise.resolve());
    autoLock.onExpire(handler);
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

  it("시각이 되면 등록된 잠금 처리를 한 번 부른다", () => {
    autoLock.schedule(30);
    vi.advanceTimersByTime(30 * 60_000 - 1);
    expect(handler).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(autoLock.dueAt).toBeNull();
    vi.advanceTimersByTime(60 * 60_000);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("다시 예약하면 이전 예약은 사라진다", () => {
    autoLock.schedule(1);
    autoLock.schedule(30);
    vi.advanceTimersByTime(60_000);
    expect(handler).not.toHaveBeenCalled();
    vi.advanceTimersByTime(29 * 60_000);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("취소하거나 앱이 종료되면 예약이 사라진다", () => {
    autoLock.schedule(1);
    autoLock.cancel();
    expect(autoLock.dueAt).toBeNull();
    autoLock.schedule(1);
    autoLock.onApplicationShutdown();
    expect(autoLock.dueAt).toBeNull();
    vi.advanceTimersByTime(10 * 60_000);
    expect(handler).not.toHaveBeenCalled();
  });

  it("늦추면 지금부터 처음 예약한 분 수 뒤로 다시 잡는다", () => {
    autoLock.schedule(5);
    vi.advanceTimersByTime(3 * 60_000);
    clock.value += 180;
    autoLock.extend();
    expect(autoLock.dueAt).toBe(clock.value + 300);
    vi.advanceTimersByTime(2 * 60_000);
    expect(handler).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3 * 60_000);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("예약이 없으면 늦추지 않는다", () => {
    autoLock.extend();
    expect(autoLock.dueAt).toBeNull();
    autoLock.schedule(1);
    autoLock.cancel();
    autoLock.extend();
    expect(autoLock.dueAt).toBeNull();
    vi.advanceTimersByTime(10 * 60_000);
    expect(handler).not.toHaveBeenCalled();
  });

  it("잠금 처리가 실패해도 예외가 밖으로 새지 않는다", async () => {
    handler.mockRejectedValueOnce(new Error("x"));
    autoLock.schedule(1);
    vi.advanceTimersByTime(60_000);
    await vi.runAllTimersAsync();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
