import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { FAKE_TOKENS, seedGoogle } from "./support/connectors.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/connectors";
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const CALENDAR = "https://www.googleapis.com/auth/calendar.readonly";

describe("F-03 연결 상태 조회", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const list = () => http().get(URL).set(AUTH);
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");

  describe("공통", () => {
    it("세션 토큰이 없으면 401", async () => {
      expect((await http().get(URL)).status).toBe(401);
    });

    it("정의되지 않은 쿼리는 400", async () => {
      expect((await http().get(`${URL}?refresh=1`).set(AUTH)).status).toBe(400);
    });
  });

  it("처음에는 NOT_CONNECTED이고 권한·시각이 비어 있다", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          connectorId: "google",
          status: "NOT_CONNECTED",
          accountEmail: null,
          grantedScopes: [],
          features: { gmailRead: false, calendarRead: false },
          connectedAt: null,
          lastUsedAt: null,
        },
      ],
    });
  });

  it("명세 예시와 같은 구조로 답하고 이메일은 가린다", async () => {
    seedGoogle(t, { connectedAt: 1_796_083_200, lastUsedAt: 1_796_083_500 });
    const res = await list();
    expect(res.body).toEqual({
      items: [
        {
          connectorId: "google",
          status: "CONNECTED",
          accountEmail: "ro**@example.test",
          grantedScopes: [GMAIL, CALENDAR],
          features: { gmailRead: true, calendarRead: true },
          connectedAt: iso(1_796_083_200),
          lastUsedAt: iso(1_796_083_500),
        },
      ],
    });
  });

  it("응답에 토큰이 없다", async () => {
    seedGoogle(t);
    const text = JSON.stringify((await list()).body);
    expect(text).not.toContain(FAKE_TOKENS.accessToken);
    expect(text).not.toContain(FAKE_TOKENS.refreshToken);
    expect(text).not.toContain("roby@example.test");
  });

  it("메일 권한만 받았으면 calendarRead=false", async () => {
    seedGoogle(t, { features: ["GMAIL_READ"] });
    const item = (await list()).body.items[0];
    expect(item.grantedScopes).toEqual([GMAIL]);
    expect(item.features).toEqual({ gmailRead: true, calendarRead: false });
  });

  it("EXPIRED·ERROR면 권한이 있어도 features는 false", async () => {
    seedGoogle(t, { status: "EXPIRED" });
    expect((await list()).body.items[0]).toEqual(
      expect.objectContaining({ status: "EXPIRED", features: { gmailRead: false, calendarRead: false } }),
    );
    seedGoogle(t, { status: "ERROR" });
    expect((await list()).body.items[0].status).toBe("ERROR");
  });

  it("잠금 중에도 200이고 이메일이 없으며 암호문을 열지 않는다", async () => {
    seedGoogle(t);
    t.keys.close();
    const open = vi.spyOn(t.app.get(FieldCrypto), "open");
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toEqual(
      expect.objectContaining({
        status: "CONNECTED",
        accountEmail: null,
        features: { gmailRead: true, calendarRead: true },
      }),
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("계정 암호문이 다른 행 것으로 바뀌면 422", async () => {
    seedGoogle(t);
    const token = t.db.conn.prepare("SELECT token_ciphertext FROM connectors").get() as { token_ciphertext: Buffer };
    t.db.conn.prepare("UPDATE connectors SET account_ciphertext = ?").run(token.token_ciphertext);
    const res = await list();
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INTEGRITY_FAILED");
  });
});
