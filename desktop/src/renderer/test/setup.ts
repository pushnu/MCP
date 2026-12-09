import { afterEach } from "vitest";

// 화면 시험(jsdom)이 끝날 때마다 그린 것을 지운다. Main 시험(node)에서는 아무것도 하지 않는다.
afterEach(async () => {
  if (typeof document === "undefined") return;
  const { cleanup } = await import("@testing-library/react");
  cleanup();
});
