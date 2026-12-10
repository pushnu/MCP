import { FetchGoogleApi } from "./fetch-google-api.js";
import { GoogleHttpError } from "./google-auth.api.js";

/** Google이 API를 켜지 않은 프로젝트에 돌려주는 403 본문(메시지는 줄였다) */
const DISABLED_BODY = {
  error: {
    code: 403,
    message: "API has not been used in project or it is disabled.",
    errors: [{ domain: "usageLimits", reason: "accessNotConfigured" }],
    status: "PERMISSION_DENIED",
    details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" }],
  },
};

const failWith = async (status: number, body: string): Promise<GoogleHttpError> => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status })),
  );
  try {
    await new FetchGoogleApi().get("https://www.googleapis.com/x", "token", new AbortController().signal);
  } catch (e) {
    return e as GoogleHttpError;
  }
  throw new Error("did not fail");
};

describe("FetchGoogleApi", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("API가 꺼진 403이면 apiDisabled", async () => {
    const e = await failWith(403, JSON.stringify(DISABLED_BODY));
    expect(e).toBeInstanceOf(GoogleHttpError);
    expect(e.status).toBe(403);
    expect(e.apiDisabled).toBe(true);
  });

  it("예전 형식(errors[].reason만 있음)도 apiDisabled", async () => {
    const e = await failWith(403, JSON.stringify({ error: { errors: [{ reason: "accessNotConfigured" }] } }));
    expect(e.apiDisabled).toBe(true);
  });

  it("다른 403과 본문이 JSON이 아닌 오류는 apiDisabled가 아니다", async () => {
    expect((await failWith(403, JSON.stringify({ error: { errors: [{ reason: "forbidden" }] } }))).apiDisabled).toBe(
      false,
    );
    expect((await failWith(403, "<html>oops</html>")).apiDisabled).toBe(false);
    expect((await failWith(500, JSON.stringify(DISABLED_BODY))).apiDisabled).toBe(false);
  });

  it("오류 메시지에 본문을 담지 않는다", async () => {
    const e = await failWith(403, JSON.stringify(DISABLED_BODY));
    expect(e.message).not.toContain("project");
  });
});
