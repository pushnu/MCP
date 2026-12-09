import { createHash } from "node:crypto";
import request from "supertest";
import { GOOGLE_OAUTH_CLIENT, googleOAuthClientFromEnv } from "../src/connector/google-oauth.config.js";
import { OAuthStateStore } from "../src/connector/oauth-state.store.js";
import { seedGoogle } from "./support/connectors.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const CONNECT = "/api/connectors/google/connect";
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const CALENDAR = "https://www.googleapis.com/auth/calendar.readonly";
const CLIENT = { clientId: "roby-test-client.apps.googleusercontent.com", clientSecret: null };

const base64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("F-01 Google 계정 연결 시작", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp({ overrides: [[GOOGLE_OAUTH_CLIENT, CLIENT]] });
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const connect = (features: string[] = ["GMAIL_READ", "CALENDAR_READ"]) =>
    http().post(CONNECT).set(AUTH).send({ features });
  const status = async () => (await http().get("/api/connectors").set(AUTH)).body.items[0].status as string;

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect(
        (
          await http()
            .post(CONNECT)
            .send({ features: ["GMAIL_READ"] })
        ).status,
      ).toBe(401);
    });

    it("잠금 중이면 423", async () => {
      t.keys.close();
      expect((await connect()).status).toBe(423);
    });

    it("정의되지 않은 본문 필드는 400", async () => {
      const res = await http()
        .post(CONNECT)
        .set(AUTH)
        .send({ features: ["GMAIL_READ"], redirectUri: "http://evil.example" });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("정의되지 않은 쿼리는 400", async () => {
      expect(
        (
          await http()
            .post(`${CONNECT}?x=1`)
            .set(AUTH)
            .send({ features: ["GMAIL_READ"] })
        ).status,
      ).toBe(400);
    });

    it.each([[[]], [["DRIVE_READ"]], [["GMAIL_READ", "GMAIL_READ"]]])("features=%j는 400", async (features) => {
      expect((await connect(features as string[])).status).toBe(400);
    });
  });

  it("명세 예시와 같은 구조로 답하고 상태는 CONNECTING", async () => {
    const res = await connect();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      connectorId: "google",
      status: "CONNECTING",
      authUrl: expect.stringMatching(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/),
      state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      requestedScopes: [GMAIL, CALENDAR],
      expiresIn: 600,
    });
    expect(await status()).toBe("CONNECTING");
  });

  it("authUrl에 S256 challenge와 state가 있고 code_verifier는 응답·DB에 없다", async () => {
    const res = await connect();
    const url = new URL(res.body.authUrl as string);
    const q = url.searchParams;
    expect(q.get("client_id")).toBe(CLIENT.clientId);
    expect(q.get("response_type")).toBe("code");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("state")).toBe(res.body.state);
    expect(q.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/connectors\/google\/callback$/);
    expect(q.get("access_type")).toBe("offline");

    const pending = t.app.get(OAuthStateStore).consume(res.body.state as string)!;
    expect(pending.features).toEqual(["GMAIL_READ", "CALENDAR_READ"]);
    expect(pending.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get("code_challenge")).toBe(base64url(createHash("sha256").update(pending.codeVerifier).digest()));

    expect(JSON.stringify(res.body)).not.toContain(pending.codeVerifier);
    const dump = JSON.stringify([
      t.db.conn.prepare("SELECT * FROM connectors").all(),
      t.db.conn.prepare("SELECT * FROM audit_logs").all(),
    ]);
    expect(dump).not.toContain(pending.codeVerifier);
    expect(dump).not.toContain(res.body.state);
  });

  it("GMAIL_READ만 요청하면 Calendar 권한을 요청하지 않는다", async () => {
    const res = await connect(["GMAIL_READ"]);
    expect(res.body.requestedScopes).toEqual([GMAIL]);
    const scope = new URL(res.body.authUrl as string).searchParams.get("scope")!;
    expect(scope.split(" ")).toContain(GMAIL);
    expect(scope).not.toContain("calendar");
  });

  it("새로 시작하면 이전 state는 무효다", async () => {
    const first = await connect();
    const second = await connect();
    const store = t.app.get(OAuthStateStore);
    expect(store.consume(first.body.state as string)).toBeNull();
    expect(store.consume(second.body.state as string)).not.toBeNull();
  });

  it("state는 한 번만 꺼낼 수 있다", async () => {
    const res = await connect();
    const store = t.app.get(OAuthStateStore);
    expect(store.consume(res.body.state as string)).not.toBeNull();
    expect(store.consume(res.body.state as string)).toBeNull();
  });

  it("11분 뒤에는 state가 없고 상태가 이전으로 돌아간다", async () => {
    const res = await connect();
    t.clock.value += 11 * 60;
    expect(t.app.get(OAuthStateStore).consume(res.body.state as string)).toBeNull();
    expect(await status()).toBe("NOT_CONNECTED");
  });

  it("이미 연결된 계정에 권한을 더하는 동안 시간이 지나면 CONNECTED로 돌아간다", async () => {
    seedGoogle(t, { features: ["GMAIL_READ"] });
    const res = await connect(["GMAIL_READ", "CALENDAR_READ"]);
    expect(res.status).toBe(200);
    expect(new URL(res.body.authUrl as string).searchParams.get("include_granted_scopes")).toBe("true");
    t.clock.value += 11 * 60;
    expect(await status()).toBe("CONNECTED");
  });

  it("이미 CONNECTED이고 요청한 권한이 모두 있으면 409 ALREADY_CONNECTED", async () => {
    seedGoogle(t, { features: ["GMAIL_READ", "CALENDAR_READ"] });
    const res = await connect(["CALENDAR_READ"]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ALREADY_CONNECTED");
    expect(await status()).toBe("CONNECTED");
  });

  it("EXPIRED면 다시 연결할 수 있다", async () => {
    seedGoogle(t, { status: "EXPIRED" });
    expect((await connect()).status).toBe(200);
  });

  it("OAuth 클라이언트가 설정되지 않았으면 409 GOOGLE_CLIENT_NOT_CONFIGURED", async () => {
    const app = await createTestApp({ overrides: [[GOOGLE_OAUTH_CLIENT, null]] });
    try {
      app.unlock();
      const res = await request(app.app.getHttpServer())
        .post(CONNECT)
        .set(AUTH)
        .send({ features: ["GMAIL_READ"] });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("GOOGLE_CLIENT_NOT_CONFIGURED");
    } finally {
      await app.close();
    }
  });

  it("앱 시작 때 CONNECTING이 남아 있으면 되돌린다", async () => {
    const app = await createTestApp({
      overrides: [[GOOGLE_OAUTH_CLIENT, CLIENT]],
      seed: (db) => db.conn.prepare("UPDATE connectors SET status = 'CONNECTING'").run(),
    });
    try {
      const row = app.db.conn.prepare("SELECT status FROM connectors").get() as { status: string };
      expect(row.status).toBe("NOT_CONNECTED");
    } finally {
      await app.close();
    }
  });

  it("환경 변수에서만 클라이언트 설정을 읽는다", () => {
    expect(googleOAuthClientFromEnv({})).toBeNull();
    expect(googleOAuthClientFromEnv({ ROBY_GOOGLE_CLIENT_ID: "  " })).toBeNull();
    expect(googleOAuthClientFromEnv({ ROBY_GOOGLE_CLIENT_ID: "id", ROBY_GOOGLE_CLIENT_SECRET: "s" })).toEqual({
      clientId: "id",
      clientSecret: "s",
    });
  });
});
