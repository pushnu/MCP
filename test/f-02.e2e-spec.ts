import { createHash } from "node:crypto";
import request from "supertest";
import { tokenAad, type TokenEnvelope } from "../src/connector/envelopes.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { CALENDAR, FakeGoogleAuthApi, GMAIL, googleOverrides } from "./support/fake-google.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const CALLBACK = "/api/connectors/google/callback";

describe("F-02 Google 로그인 콜백", () => {
  let t: TestApp;
  let google: FakeGoogleAuthApi;

  beforeEach(async () => {
    google = new FakeGoogleAuthApi();
    google.exchangeCode.mockResolvedValue(google.tokens());
    t = await createTestApp({
      overrides: googleOverrides(google),
    });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const start = async (features = ["GMAIL_READ", "CALENDAR_READ"]) => {
    const res = await http().post("/api/connectors/google/connect").set(AUTH).send({ features });
    expect(res.status).toBe(200);
    return { state: res.body.state as string, authUrl: new URL(res.body.authUrl as string) };
  };
  const callback = (query: Record<string, string>) => http().get(CALLBACK).query(query);
  const connector = async () => (await http().get("/api/connectors").set(AUTH)).body.items[0];
  const storedToken = () => {
    const row = t.db.conn.prepare("SELECT token_ciphertext FROM connectors").get() as {
      token_ciphertext: Buffer | null;
    };
    return row.token_ciphertext === null
      ? null
      : t.app.get(FieldCrypto).openJson<TokenEnvelope>(row.token_ciphertext, tokenAad("google"));
  };

  it("성공하면 HTML로 답하고 토큰·계정·권한을 저장해 CONNECTED", async () => {
    const { state, authUrl } = await start();
    const res = await callback({
      code: "auth-code-roby",
      state,
      scope: `${GMAIL} ${CALENDAR}`,
      authuser: "0",
      prompt: "consent",
    });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.text).toContain("Google 계정이 연결되었습니다. 로비 앱으로 돌아가 주세요.");
    expect(res.text).not.toContain("fake-access-roby");
    expect(res.text).not.toContain("auth-code-roby");

    const call = google.exchangeCode.mock.calls[0]![0];
    expect(call.code).toBe("auth-code-roby");
    expect(call.redirectUri).toBe(authUrl.searchParams.get("redirect_uri"));
    expect(createHash("sha256").update(call.codeVerifier).digest("base64url")).toBe(
      authUrl.searchParams.get("code_challenge"),
    );

    expect(await connector()).toEqual(
      expect.objectContaining({
        status: "CONNECTED",
        accountEmail: "ro**@example.test",
        grantedScopes: [GMAIL, CALENDAR],
        features: { gmailRead: true, calendarRead: true },
        connectedAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
      }),
    );
    expect(storedToken()).toEqual({
      accessToken: "fake-access-roby",
      refreshToken: "fake-refresh-roby",
      expiresAt: t.clock.now() + 3600,
    });
    const raw = JSON.stringify(t.db.conn.prepare("SELECT * FROM connectors").all());
    expect(raw).not.toContain("fake-refresh-roby");
  });

  it("앱 세션 없이 동작하지만 다른 API는 여전히 401", async () => {
    const { state } = await start();
    expect((await callback({ code: "c", state })).status).toBe(200);
    expect((await http().get("/api/connectors")).status).toBe(401);
  });

  it("같은 state 두 번째 사용은 400 STATE_MISMATCH", async () => {
    const { state } = await start();
    expect((await callback({ code: "c", state })).status).toBe(200);
    const again = await callback({ code: "c", state });
    expect(again.status).toBe(400);
    expect(again.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(again.text).toContain("(STATE_MISMATCH)");
    expect(google.exchangeCode).toHaveBeenCalledTimes(1);
  });

  it("모르는 state는 400이고 대기 중인 연결은 그대로다", async () => {
    await start();
    const res = await callback({ code: "c", state: "not-the-state" });
    expect(res.status).toBe(400);
    expect(res.text).toContain("(STATE_MISMATCH)");
    expect((await connector()).status).toBe("CONNECTING");
  });

  it("11분 뒤의 콜백은 400", async () => {
    const { state } = await start();
    t.clock.value += 11 * 60;
    const res = await callback({ code: "c", state });
    expect(res.status).toBe(400);
    expect(google.exchangeCode).not.toHaveBeenCalled();
    expect((await connector()).status).toBe("NOT_CONNECTED");
  });

  it("error=<script>가 응답 HTML에 나타나지 않고 400 ACCESS_DENIED", async () => {
    const { state } = await start();
    const res = await callback({ error: "<script>alert(1)</script>", state });
    expect(res.status).toBe(400);
    expect(res.text).toContain("(ACCESS_DENIED)");
    expect(res.text).not.toContain("<script>");
    expect(res.text).not.toContain("alert");
    expect(google.exchangeCode).not.toHaveBeenCalled();
    expect((await connector()).status).toBe("NOT_CONNECTED");
  });

  it("state가 없으면 400 HTML", async () => {
    const res = await callback({ code: "c" });
    expect(res.status).toBe(400);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
  });

  it("code가 없으면 400이고 연결을 되돌린다", async () => {
    const { state } = await start();
    const res = await callback({ state });
    expect(res.status).toBe(400);
    expect((await connector()).status).toBe("NOT_CONNECTED");
  });

  it("잠금 중 콜백은 423이고 Google 토큰 주소를 부르지 않는다", async () => {
    const { state } = await start();
    t.keys.close();
    const res = await callback({ code: "c", state });
    expect(res.status).toBe(423);
    expect(res.text).toContain("(VAULT_LOCKED)");
    expect(google.exchangeCode).not.toHaveBeenCalled();
    t.unlock();
    expect((await connector()).status).toBe("NOT_CONNECTED");
  });

  it("토큰을 받는 동안 잠기면 저장하지 않고 받은 토큰을 폐기한 뒤 423", async () => {
    const { state } = await start();
    google.exchangeCode.mockImplementation(async () => {
      t.keys.close();
      return google.tokens();
    });
    const res = await callback({ code: "c", state });
    expect(res.status).toBe(423);
    expect(google.revoke).toHaveBeenCalledWith("fake-refresh-roby", expect.anything());
    t.unlock();
    expect(storedToken()).toBeNull();
    expect((await connector()).status).toBe("NOT_CONNECTED");
  });

  it("토큰 교환이 실패하면 502이고 연결을 되돌린다", async () => {
    const { state } = await start();
    google.exchangeCode.mockRejectedValue(new Error("invalid_grant"));
    const res = await callback({ code: "c", state });
    expect(res.status).toBe(502);
    expect(res.text).toContain("(GOOGLE_TOKEN_EXCHANGE_FAILED)");
    expect(res.text).not.toContain("invalid_grant");
    expect((await connector()).status).toBe("NOT_CONNECTED");
  });

  it("10초 제한 신호를 넘긴다", async () => {
    const { state } = await start();
    await callback({ code: "c", state });
    const signal = google.exchangeCode.mock.calls[0]![1];
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("refresh token이 없으면 502이고 저장하지 않는다", async () => {
    const { state } = await start();
    google.exchangeCode.mockResolvedValue(google.tokens({ refreshToken: null }));
    const res = await callback({ code: "c", state });
    expect(res.status).toBe(502);
    expect(storedToken()).toBeNull();
    expect(google.revoke).toHaveBeenCalledWith("fake-access-roby", expect.anything());
  });

  it("사용자가 메일 권한만 허용하면 그것만 저장한다", async () => {
    const { state } = await start();
    google.exchangeCode.mockResolvedValue(google.tokens({ scope: `openid email ${GMAIL}` }));
    expect((await callback({ code: "c", state })).status).toBe(200);
    const item = await connector();
    expect(item.grantedScopes).toEqual([GMAIL]);
    expect(item.features).toEqual({ gmailRead: true, calendarRead: false });
  });

  it("id_token에 이메일이 없으면 502", async () => {
    const { state } = await start();
    google.exchangeCode.mockResolvedValue(google.tokens({ idToken: null }));
    expect((await callback({ code: "c", state })).status).toBe(502);
    expect(storedToken()).toBeNull();
  });
});
