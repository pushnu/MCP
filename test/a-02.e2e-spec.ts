import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createDecipheriv, scryptSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { configureApp } from "../src/configure-app.js";
import { Clock } from "../src/core/clock.js";
import { Db } from "../src/core/db.js";
import { KeyStore } from "../src/core/key-store.js";
import { prepareDatabase } from "../src/core/startup.js";
import { AUTH, createTestApp, TEST_TOKEN, type TestApp } from "./support/test-app.js";

// scrypt(N=2^17)를 실제 값으로 돌리므로 넉넉히 잡는다.
vi.setConfig({ testTimeout: 30_000 });

const URL = "/api/vault/setup";
// 가상 인물 김로비의 시험용 비밀번호. 저장 파일·로그·응답에 나오면 안 된다.
const PASSWORD = "roby-demo-password";
const OTHER_PASSWORD = "roby-other-password";
const BODY = { password: PASSWORD, passwordConfirm: PASSWORD };
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

interface MetaRow {
  public_id: string;
  kdf_salt: Buffer;
  kdf_n: number;
  kdf_r: number;
  kdf_p: number;
  wrapped_dek: Buffer;
  failed_attempts: number;
  locked_until: number | null;
  created_at: number;
}

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/**
 * 구현 코드를 쓰지 않고 저장된 값만으로 DEK를 꺼낸다 (A-03이 할 일과 같다).
 * BLOB = 0x01 | nonce(12) | tag(16) | 감싼 DEK(32), AAD = "vault_meta|public_id|dek". 열 수 없으면 null.
 */
function unwrapStoredDek(row: MetaRow, password: string): Buffer | null {
  const kek = scryptSync(password.normalize("NFKC"), row.kdf_salt, 32, {
    N: row.kdf_n,
    r: row.kdf_r,
    p: row.kdf_p,
    maxmem: 256 * 1024 * 1024,
  });
  try {
    const blob = row.wrapped_dek;
    const d = createDecipheriv("aes-256-gcm", kek, blob.subarray(1, 13), { authTagLength: 16 });
    d.setAAD(Buffer.from(`vault_meta|${row.public_id}|dek`));
    d.setAuthTag(blob.subarray(13, 29));
    return Buffer.concat([d.update(blob.subarray(29)), d.final()]);
  } catch {
    return null;
  }
}

/** 이 DEK로 연 KeyStore가 만드는 칸 암호화 키. 메모리의 키와 같은지 견줄 때 쓴다. */
function fieldKeyOf(dek: Buffer): Buffer {
  const keys = new KeyStore();
  keys.open(dek);
  const key = keys.subkey("field-enc");
  keys.close();
  return key;
}

describe("A-02 보관함 최초 설정", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(async () => {
    await t.close();
  });

  const post = (body: unknown) =>
    request(t.app.getHttpServer())
      .post(URL)
      .set(AUTH)
      .send(body as object);
  const metaRows = () => t.db.conn.prepare("SELECT * FROM vault_meta").all() as MetaRow[];

  it("201이고 명세 예시와 같은 구조이며 설정 직후에는 열려 있다", async () => {
    const res = await post(BODY);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      vaultId: expect.stringMatching(new RegExp(`^VLT_${UUID}$`)),
      status: "UNLOCKED",
      recovery: { configured: false, message: "복구 수단을 설정해야 PC 교체 시 자료를 복원할 수 있습니다." },
      createdAt: toIsoSeconds(t.clock.now()),
    });
    expect(t.keys.unlocked).toBe(true);

    const status = await request(t.app.getHttpServer()).get("/api/system/status").set(AUTH);
    expect(status.body.vault).toMatchObject({ initialized: true, status: "UNLOCKED" });
  });

  it("KDF 값과 감싼 DEK만 저장하고 감사 기록 VAULT_SETUP을 남긴다", async () => {
    const res = await post(BODY);
    expect(res.status).toBe(201);

    const rows = metaRows();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(`VLT_${row.public_id}`).toBe(res.body.vaultId);
    expect(row.kdf_salt).toHaveLength(16);
    expect({ n: row.kdf_n, r: row.kdf_r, p: row.kdf_p }).toEqual({ n: 2 ** 17, r: 8, p: 1 });
    expect(row.wrapped_dek).toHaveLength(61);
    expect(row.wrapped_dek[0]).toBe(1);
    expect(row.failed_attempts).toBe(0);
    expect(row.locked_until).toBeNull();
    expect(row.created_at).toBe(t.clock.now());

    const logs = t.db.conn
      .prepare(
        "SELECT actor, channel, action, result, reason_code, target_type, target_id, used_fields, occurred_at FROM audit_logs",
      )
      .all();
    expect(logs).toEqual([
      {
        actor: "USER",
        channel: "HTTP",
        action: "VAULT_SETUP",
        result: "SUCCEEDED",
        reason_code: null,
        target_type: "VAULT",
        target_id: res.body.vaultId,
        used_fields: "[]",
        occurred_at: t.clock.now(),
      },
    ]);
  });

  it("같은 DB 파일로 앱을 다시 띄우면 잠겨 있고 같은 비밀번호로 저장된 DEK가 풀린다", async () => {
    expect((await post(BODY)).status).toBe(201);
    const fieldKey = t.keys.subkey("field-enc");

    // A-03이 아직 없어서, 다시 띄운 앱의 상태와 저장된 값으로 확인한다.
    let again: INestApplication | undefined;
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule.forRoot({ dbPath: t.db.conn.name, sessionToken: TEST_TOKEN })],
      })
        .overrideProvider(Clock)
        .useValue(t.clock)
        .compile();
      again = moduleRef.createNestApplication({ logger: false });
      configureApp(again);
      const db = again.get(Db);
      prepareDatabase(db, t.clock.now());
      await again.init();

      const status = await request(again.getHttpServer()).get("/api/system/status").set(AUTH);
      expect(status.body.vault).toMatchObject({ initialized: true, status: "LOCKED" });
      const retry = await request(again.getHttpServer()).post(URL).set(AUTH).send(BODY);
      expect(retry.status).toBe(409);
      expect(again.get(KeyStore).unlocked).toBe(false);

      const row = db.conn.prepare("SELECT * FROM vault_meta WHERE id = 1").get() as MetaRow;
      const dek = unwrapStoredDek(row, PASSWORD);
      expect(dek).toHaveLength(32);
      expect(fieldKeyOf(dek!).equals(fieldKey)).toBe(true);
      expect(unwrapStoredDek(row, OTHER_PASSWORD)).toBeNull();
    } finally {
      await again?.close();
    }
  });

  it("동시에 두 번 호출하면 201 하나, 409 하나", async () => {
    const results = await Promise.all([post(BODY), post(BODY)]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body).toEqual({
      error: { code: "VAULT_ALREADY_INITIALIZED", message: "이미 보관함이 설정되어 있습니다." },
    });

    const rows = metaRows();
    expect(rows).toHaveLength(1);
    expect(`VLT_${rows[0]!.public_id}`).toBe(results.find((r) => r.status === 201)!.body.vaultId);
    // 메모리의 키는 저장에 성공한 쪽의 DEK여야 한다.
    const dek = unwrapStoredDek(rows[0]!, PASSWORD);
    expect(dek).not.toBeNull();
    expect(fieldKeyOf(dek!).equals(t.keys.subkey("field-enc"))).toBe(true);
    expect(t.db.conn.prepare("SELECT count(*) AS n FROM audit_logs").get()).toEqual({ n: 1 });
  });

  it("이미 설정했으면 409이고 저장된 값이 바뀌지 않는다", async () => {
    expect((await post(BODY)).status).toBe(201);
    const before = metaRows();
    const res = await post({ password: OTHER_PASSWORD, passwordConfirm: OTHER_PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: "VAULT_ALREADY_INITIALIZED", message: "이미 보관함이 설정되어 있습니다." },
    });
    expect(metaRows()).toEqual(before);
  });

  it("DB 파일 바이트와 로그에 비밀번호·DEK가 없다", async () => {
    const written: string[] = [];
    const capture = (...args: unknown[]): boolean => {
      written.push(args.map((a) => (a instanceof Error ? `${a.name} ${a.message} ${a.stack}` : String(a))).join(" "));
      return true;
    };
    t.app.useLogger({ log: capture, error: capture, warn: capture, debug: capture, verbose: capture, fatal: capture });
    const out = vi.spyOn(process.stdout, "write").mockImplementation(capture);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(capture);
    let responses: string;
    try {
      const mismatch = await post({ password: PASSWORD, passwordConfirm: OTHER_PASSWORD });
      const created = await post(BODY);
      const conflict = await post(BODY);
      expect([mismatch.status, created.status, conflict.status]).toEqual([400, 201, 409]);
      responses = JSON.stringify([mismatch.body, created.body, conflict.body]);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }

    const dek = unwrapStoredDek(metaRows()[0]!, PASSWORD);
    expect(dek).toHaveLength(32);
    t.db.conn.pragma("wal_checkpoint(TRUNCATE)");
    const dir = dirname(t.db.conn.name);
    const bytes = Buffer.concat(readdirSync(dir).map((name) => readFileSync(join(dir, name))));
    expect(bytes.length).toBeGreaterThan(0);
    for (const secret of [
      Buffer.from(PASSWORD),
      Buffer.from(PASSWORD, "utf16le"),
      Buffer.from(OTHER_PASSWORD),
      dek!,
      Buffer.from(dek!.toString("hex")),
      Buffer.from(dek!.toString("base64")),
    ])
      expect(bytes.includes(secret)).toBe(false);

    for (const text of [written.join("\n"), responses]) {
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(OTHER_PASSWORD);
      expect(text).not.toContain(dek!.toString("hex"));
      expect(text).not.toContain(dek!.toString("base64"));
    }
  });

  it("8자 미만, 확인 불일치, 빠진 값은 400이고 vault_meta가 비어 있다", async () => {
    const short = await post({ password: "1234567", passwordConfirm: "1234567" });
    expect(short.status).toBe(400);
    expect(short.body).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: expect.any(String),
        details: { fields: ["password", "passwordConfirm"] },
      },
    });

    const mismatch = await post({ password: PASSWORD, passwordConfirm: OTHER_PASSWORD });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String), details: { fields: ["passwordConfirm"] } },
    });

    for (const body of [
      { password: PASSWORD },
      { passwordConfirm: PASSWORD },
      { password: 12345678, passwordConfirm: 12345678 },
      { password: null, passwordConfirm: null },
      { password: "x".repeat(129), passwordConfirm: "x".repeat(129) },
      {},
    ]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }

    expect(metaRows()).toEqual([]);
    expect(t.keys.unlocked).toBe(false);
    expect(t.db.conn.prepare("SELECT count(*) AS n FROM audit_logs").get()).toEqual({ n: 0 });
    const status = await request(t.app.getHttpServer()).get("/api/system/status").set(AUTH);
    expect(status.body.vault.status).toBe("UNINITIALIZED");
  });

  it("정의되지 않은 본문 필드는 400 VALIDATION_ERROR", async () => {
    const res = await post({ ...BODY, hint: "x" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String), details: { fields: ["hint"] } },
    });
    expect(metaRows()).toEqual([]);
  });

  it("정의되지 않은 쿼리는 400 VALIDATION_ERROR", async () => {
    const res = await request(t.app.getHttpServer()).post(`${URL}?force=true`).set(AUTH).send(BODY);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String), details: { fields: ["force"] } },
    });
    expect(metaRows()).toEqual([]);
  });

  it("세션 토큰이 없으면 401 SESSION_INVALID", async () => {
    const res = await request(t.app.getHttpServer()).post(URL).send(BODY);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: "SESSION_INVALID", message: expect.any(String) } });
    expect(metaRows()).toEqual([]);
  });

  it("틀린 세션 토큰은 401", async () => {
    const res = await request(t.app.getHttpServer()).post(URL).set("Authorization", "Bearer wrong").send(BODY);
    expect(res.status).toBe(401);
    expect(metaRows()).toEqual([]);
  });
});
