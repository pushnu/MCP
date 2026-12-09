import request from "supertest";
import { tokenAad, type TokenEnvelope } from "../src/connector/envelopes.js";
import { GoogleAccess } from "../src/connector/google-access.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { FAKE_TOKENS, seedGoogle } from "./support/connectors.js";
import { FakeGoogleAuthApi, googleOverrides } from "./support/fake-google.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL_ = "/api/connectors/google";

describe("F-04 Google 연결 해제", () => {
  let t: TestApp;
  let google: FakeGoogleAuthApi;

  beforeEach(async () => {
    google = new FakeGoogleAuthApi();
    t = await createTestApp({ overrides: googleOverrides(google) });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const disconnect = () => http().delete(URL_).set(AUTH);
  const row = () =>
    t.db.conn
      .prepare(
        "SELECT status, granted_scopes, account_ciphertext, token_ciphertext, connected_at FROM connectors WHERE connector_id = 'google'",
      )
      .get() as {
      status: string;
      granted_scopes: string;
      account_ciphertext: Buffer | null;
      token_ciphertext: Buffer | null;
      connected_at: number | null;
    };
  const storedToken = () => {
    const r = row();
    return r.token_ciphertext === null
      ? null
      : t.app.get(FieldCrypto).openJson<TokenEnvelope>(r.token_ciphertext, tokenAad("google"));
  };

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      seedGoogle(t);
      expect((await http().delete(URL_)).status).toBe(401);
    });

    it("잠금 중이면 423이고 토큰이 남아 있다", async () => {
      seedGoogle(t);
      t.keys.close();
      expect((await disconnect()).status).toBe(423);
      expect(row().token_ciphertext).not.toBeNull();
    });

    it("정의되지 않은 쿼리는 400", async () => {
      seedGoogle(t);
      const res = await http().delete(URL_).query({ force: "true" }).set(AUTH);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      seedGoogle(t);
      const res = await http().delete(URL_).set(AUTH).send({ revoke: false });
      expect(res.status).toBe(400);
    });
  });

  it("연결을 끊고 명세 예시와 같은 구조로 답한다", async () => {
    seedGoogle(t);
    const res = await disconnect();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      connectorId: "google",
      status: "NOT_CONNECTED",
      tokenRevoked: true,
      disconnectedAt: new Date(t.clock.now() * 1000).toISOString().replace(".000Z", "Z"),
    });
    expect(google.revoke).toHaveBeenCalledTimes(1);
    expect(google.revoke.mock.calls[0]![0]).toBe(FAKE_TOKENS.refreshToken);

    const r = row();
    expect(r.status).toBe("NOT_CONNECTED");
    expect(r.token_ciphertext).toBeNull();
    expect(r.account_ciphertext).toBeNull();
    expect(JSON.parse(r.granted_scopes)).toEqual([]);
    expect(r.connected_at).toBeNull();

    const list = await http().get("/api/connectors").set(AUTH);
    expect(list.body.items[0]).toMatchObject({ status: "NOT_CONNECTED", accountEmail: null, grantedScopes: [] });
  });

  it("폐기 요청이 실패해도 DB에 토큰이 없고 tokenRevoked=false", async () => {
    seedGoogle(t);
    google.revoke.mockRejectedValue(new Error("google revoke endpoint 503"));
    const res = await disconnect();
    expect(res.status).toBe(200);
    expect(res.body.tokenRevoked).toBe(false);
    expect(row().token_ciphertext).toBeNull();
    expect(row().status).toBe("NOT_CONNECTED");
  });

  it("폐기 요청은 토큰을 DB에서 지운 뒤에 보낸다", async () => {
    seedGoogle(t);
    let tokenAtRevoke: Buffer | null | undefined;
    google.revoke.mockImplementation(async () => {
      tokenAtRevoke = row().token_ciphertext;
    });
    await disconnect();
    expect(tokenAtRevoke).toBeNull();
  });

  it("연결되어 있지 않으면 409 GOOGLE_NOT_CONNECTED", async () => {
    const res = await disconnect();
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ code: "GOOGLE_NOT_CONNECTED", message: "연결된 Google 계정이 없습니다." });
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("두 번 해제하면 두 번째는 409", async () => {
    seedGoogle(t);
    expect((await disconnect()).status).toBe(200);
    expect((await disconnect()).status).toBe(409);
  });

  it.each(["EXPIRED", "ERROR"] as const)("%s 상태도 해제할 수 있다", async (status) => {
    seedGoogle(t, { status });
    const res = await disconnect();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("NOT_CONNECTED");
    expect(row().token_ciphertext).toBeNull();
  });

  it("저장된 토큰이 열리지 않으면 422이고 연결 상태는 그대로다", async () => {
    seedGoogle(t);
    t.db.conn.prepare("UPDATE connectors SET token_ciphertext = ? WHERE connector_id = 'google'").run(Buffer.alloc(40));
    const res = await disconnect();
    expect(res.status).toBe(422);
    expect(row().status).toBe("CONNECTED");
  });

  it("해제 뒤 Google 호출은 409 GOOGLE_NOT_CONNECTED", async () => {
    seedGoogle(t);
    await disconnect();
    const call = vi.fn().mockResolvedValue("ok");
    await expect(t.app.get(GoogleAccess).withToken("GMAIL_READ", call)).rejects.toMatchObject({
      status: 409,
      code: "GOOGLE_NOT_CONNECTED",
    });
    expect(call).not.toHaveBeenCalled();
  });

  it("해제와 동시에 토큰 갱신이 끝나도 토큰이 되살아나지 않는다", async () => {
    seedGoogle(t);
    // 저장된 access token을 만료시켜 갱신이 일어나게 한다.
    t.clock.value += 7200;
    let finishRefresh!: () => void;
    google.refresh.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishRefresh = () => resolve(google.tokens({ accessToken: "fake-access-renewed", refreshToken: null }));
        }),
    );
    const call = vi.fn().mockResolvedValue("ok");
    const pending = t.app.get(GoogleAccess).withToken("GMAIL_READ", call);
    const settled = pending.then(
      () => "resolved",
      (e: unknown) => e,
    );
    await vi.waitFor(() => expect(google.refresh).toHaveBeenCalledTimes(1));

    expect((await disconnect()).status).toBe(200);
    finishRefresh();

    expect(await settled).toMatchObject({ status: 409, code: "GOOGLE_NOT_CONNECTED" });
    expect(call).not.toHaveBeenCalled();
    expect(storedToken()).toBeNull();
    expect(row().status).toBe("NOT_CONNECTED");
  });

  it("해제하면 진행 중인 Google 호출의 signal이 취소된다", async () => {
    seedGoogle(t);
    let seen: AbortSignal | undefined;
    let release!: () => void;
    const pending = t.app.get(GoogleAccess).withToken("GMAIL_READ", (_token, signal) => {
      seen = signal;
      return new Promise<string>((resolve) => {
        release = () => resolve("late");
      });
    });
    await vi.waitFor(() => expect(seen).toBeDefined());
    await disconnect();
    expect(seen!.aborted).toBe(true);
    release();
    await pending.catch(() => undefined);
  });

  it("연결 대기 중(CONNECTING)이면 대기를 끝내 늦은 콜백이 연결하지 못한다", async () => {
    seedGoogle(t, { features: ["GMAIL_READ"] });
    const start = await http()
      .post("/api/connectors/google/connect")
      .set(AUTH)
      .send({ features: ["CALENDAR_READ"] });
    expect(start.status).toBe(200);
    expect((await disconnect()).status).toBe(200);

    google.exchangeCode.mockResolvedValue(google.tokens());
    const cb = await http()
      .get("/api/connectors/google/callback")
      .query({ code: "auth-code-roby", state: start.body.state as string });
    expect(cb.status).toBe(400);
    expect(google.exchangeCode).not.toHaveBeenCalled();
    expect(row().token_ciphertext).toBeNull();
    expect(row().status).toBe("NOT_CONNECTED");
  });
});
