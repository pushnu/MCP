import { LockRegistry } from "./lock-registry.js";

describe("LockRegistry", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("3초 안에 끝나지 않는 작업은 RECONCILIATION_REQUIRED", async () => {
    vi.useFakeTimers();
    const registry = new LockRegistry();
    registry.register({ operationId: "a", type: "ANALYSIS", cancel: () => new Promise(() => {}) });
    registry.register({
      operationId: "b",
      type: "EVENT_CREATE",
      cancel: () => new Promise((resolve) => setTimeout(() => resolve("COMPLETED_BEFORE_LOCK"), 2_999)),
    });
    const result = registry.interruptAll();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await result).toEqual([
      { operationId: "a", type: "ANALYSIS", result: "RECONCILIATION_REQUIRED" },
      { operationId: "b", type: "EVENT_CREATE", result: "COMPLETED_BEFORE_LOCK" },
    ]);
  });

  it("취소가 예외로 끝나면 RECONCILIATION_REQUIRED", async () => {
    const registry = new LockRegistry();
    registry.register({ operationId: "a", type: "ANALYSIS", cancel: () => Promise.reject(new Error("x")) });
    registry.register({
      operationId: "b",
      type: "ANALYSIS",
      cancel: () => {
        throw new Error("sync");
      },
    });
    expect(await registry.interruptAll()).toEqual([
      { operationId: "a", type: "ANALYSIS", result: "RECONCILIATION_REQUIRED" },
      { operationId: "b", type: "ANALYSIS", result: "RECONCILIATION_REQUIRED" },
    ]);
  });

  it("작업은 동시에 기다린다(작업마다 3초)", async () => {
    vi.useFakeTimers();
    const registry = new LockRegistry();
    for (const id of ["a", "b", "c"])
      registry.register({ operationId: id, type: "ANALYSIS", cancel: () => new Promise(() => {}) });
    let settled = false;
    const result = registry.interruptAll().then((r) => {
      settled = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(settled).toBe(true);
    expect(await result).toHaveLength(3);
  });

  it("해제 함수를 부르면 목록에서 빠지고, 두 번 불러도 괜찮다", async () => {
    const registry = new LockRegistry();
    const cancel = vi.fn(() => Promise.resolve("CANCELLED" as const));
    const off = registry.register({ operationId: "a", type: "ANALYSIS", cancel });
    off();
    off();
    expect(await registry.interruptAll()).toEqual([]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("잠그는 동안 register는 423을 던지고, 끝나면 다시 받는다", async () => {
    const registry = new LockRegistry();
    let inside: unknown;
    registry.register({
      operationId: "a",
      type: "ANALYSIS",
      cancel: () => {
        try {
          registry.register({ operationId: "b", type: "ANALYSIS", cancel: vi.fn() });
        } catch (e) {
          inside = e;
        }
        return Promise.resolve("CANCELLED");
      },
    });
    await registry.interruptAll();
    expect(inside).toMatchObject({ code: "VAULT_LOCKED" });
    expect(() => registry.register({ operationId: "c", type: "ANALYSIS", cancel: vi.fn() })).not.toThrow();
  });
});
