import { describe, expect, it } from "vitest";
import { buildApiUrl, isGoogleAuthUrl, parseApiRequest, RequestRejected } from "./request-guard";

describe("parseApiRequest", () => {
  it("올바른 요청은 그대로 돌려준다", () => {
    const req = parseApiRequest({ method: "GET", path: "/candidates/cand_1", query: { limit: 20 } });
    expect(req).toEqual({ method: "GET", path: "/candidates/cand_1", query: { limit: 20 }, body: undefined });
  });

  it.each([null, "GET /status", 1, []])("객체가 아니면 막는다 (%#)", (raw) => {
    expect(() => parseApiRequest(raw)).toThrow(RequestRejected);
  });

  it("허용하지 않은 method를 막는다", () => {
    expect(() => parseApiRequest({ method: "OPTIONS", path: "/status" })).toThrow(RequestRejected);
  });

  it.each(["status", "/../status", "/a//b", "/a?b=1", "/a%2Fb", "/a/b c", `/${"a".repeat(300)}`])(
    "path 형식이 아니면 막는다: %s",
    (path) => {
      expect(() => parseApiRequest({ method: "GET", path })).toThrow(RequestRejected);
    },
  );

  it("Google 콜백 경로는 화면에서 부를 수 없다", () => {
    expect(() => parseApiRequest({ method: "GET", path: "/connectors/google/callback" })).toThrow(
      "화면에서 부를 수 없는 경로입니다.",
    );
  });

  it("query 이름과 값을 검사한다", () => {
    expect(() => parseApiRequest({ method: "GET", path: "/a", query: { "x-y": "1" } })).toThrow(RequestRejected);
    expect(() => parseApiRequest({ method: "GET", path: "/a", query: { x: { y: 1 } } })).toThrow(RequestRejected);
    expect(() => parseApiRequest({ method: "GET", path: "/a", query: { x: Number.NaN } })).toThrow(RequestRejected);
    expect(() => parseApiRequest({ method: "GET", path: "/a", query: { x: [1] } })).toThrow(RequestRejected);
    expect(() => parseApiRequest({ method: "GET", path: "/a", query: ["x"] })).toThrow(RequestRejected);
  });
});

describe("buildApiUrl", () => {
  it("127.0.0.1의 /api 아래 주소를 만들고 빈 값은 빼고 배열은 여러 번 넣는다", () => {
    const url = buildApiUrl(4321, {
      method: "GET",
      path: "/mail/messages",
      query: { keywords: "교육 안내", hasAttachment: true, cursor: null, skip: undefined, ids: ["a", "b"] },
    });
    expect(url.origin).toBe("http://127.0.0.1:4321");
    expect(url.pathname).toBe("/api/mail/messages");
    expect(url.searchParams.get("keywords")).toBe("교육 안내");
    expect(url.searchParams.get("hasAttachment")).toBe("true");
    expect(url.searchParams.has("cursor")).toBe(false);
    expect(url.searchParams.has("skip")).toBe(false);
    expect(url.searchParams.getAll("ids")).toEqual(["a", "b"]);
  });
});

describe("isGoogleAuthUrl", () => {
  it.each([
    ["https://accounts.google.com/o/oauth2/v2/auth?x=1", true],
    ["http://accounts.google.com/o/oauth2/v2/auth", false],
    ["https://accounts.google.com.example.com/", false],
    ["https://example.com/?u=https://accounts.google.com", false],
    ["javascript:alert(1)", false],
    ["not a url", false],
    [42, false],
  ])("%s → %s", (raw, expected) => {
    expect(isGoogleAuthUrl(raw)).toBe(expected);
  });
});
