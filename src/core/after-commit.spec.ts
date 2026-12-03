import { AfterCommit } from "./after-commit.js";

describe("AfterCommit", () => {
  it("등록된 작업이 없으면 아무 일도 하지 않는다", () => {
    expect(() => new AfterCommit().run("recheckOpen")).not.toThrow();
  });

  it("작업 하나가 실패해도 나머지는 실행되고 예외가 밖으로 나오지 않는다", () => {
    const after = new AfterCommit();
    const second = vi.fn();
    after.register("recheckOpen", () => {
      throw new Error("boom");
    });
    after.register("recheckOpen", second);
    expect(() => after.run("recheckOpen")).not.toThrow();
    expect(second).toHaveBeenCalledOnce();
  });
});
