import { randomUUID } from "node:crypto";
import request from "supertest";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/profile/fields";

// 가상 인물 김로비의 값
const ROBY = {
  NAME: "김로비",
  PHONE: "010-1234-5678",
  EMAIL: "roby@example.com",
  BIRTH_DATE: "2003-04-05",
  ADDRESS: "부산광역시 금정구 부산대학로 63",
  SCHOOL: "부산대학교",
  STUDENT_ID: "202312345",
  MAJOR: "정보컴퓨터공학부",
  BANK_ACCOUNT: "123-456-789012",
};

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

describe("B-01 개인정보 항목 조회", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const get = (query = "") => request(t.app.getHttpServer()).get(`${URL}${query}`).set(AUTH);

  /** B-02를 거치지 않고 항목 하나를 저장한다. CUSTOM이면 field_types에도 코드를 만든다. */
  function insertField(
    code: string,
    envelope: { value: string; label?: string },
    opts: { revision?: number; confirmedAt?: number | null; validUntil?: string; sourceDocumentId?: number } = {},
  ): void {
    const revision = opts.revision ?? 1;
    if (code.startsWith("CUSTOM:"))
      t.db.conn.prepare("INSERT INTO field_types(code, label, category) VALUES (?, '직접 입력', 'ETC')").run(code);
    const blob = t.app.get(FieldCrypto).sealJson(envelope, `personal_fields|${code}|${revision}|value`);
    t.db.conn
      .prepare(
        `INSERT INTO personal_fields(field_code, value_ciphertext, updated_at, revision, valid_until, source_document_id, confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        code,
        blob,
        t.clock.now(),
        revision,
        opts.validUntil ?? null,
        opts.sourceDocumentId ?? null,
        opts.confirmedAt === undefined ? t.clock.now() : opts.confirmedAt,
      );
  }

  function insertAll(): void {
    for (const [code, value] of Object.entries(ROBY)) insertField(code, { value });
  }

  it("명세 예시와 같은 구조이고 기본은 마스킹한다", async () => {
    insertAll();
    t.db.conn.prepare("UPDATE app_counters SET value = 3 WHERE name = 'profile'").run();
    const res = await get("?keys=NAME,PHONE,EMAIL");
    expect(res.status).toBe(200);
    const common = {
      masked: true,
      sourceDocumentId: null,
      validUntil: null,
      revision: 1,
      confirmedAt: iso(t.clock.now()),
      updatedAt: iso(t.clock.now()),
    };
    expect(res.body).toEqual({
      items: [
        { fieldId: "NAME", key: "NAME", label: "이름", category: "BASIC", value: "김*비", ...common },
        { fieldId: "PHONE", key: "PHONE", label: "연락처", category: "CONTACT", value: "010-****-5678", ...common },
        { fieldId: "EMAIL", key: "EMAIL", label: "이메일", category: "CONTACT", value: "ro**@example.com", ...common },
      ],
      profileRevision: 3,
    });
  });

  it("기본 조회에는 어떤 항목도 원문 전체가 나오지 않는다(1글자 값 포함)", async () => {
    insertAll();
    insertField(`CUSTOM:${randomUUID()}`, { value: "가", label: "한 글자" });
    insertField(`CUSTOM:${randomUUID()}`, { value: "AB", label: "두 글자" });
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(11);
    const text = JSON.stringify(res.body);
    for (const value of [...Object.values(ROBY), "가", "AB"]) expect(text).not.toContain(`"${value}"`);
    for (const item of res.body.items as { value: string; masked: boolean }[]) {
      expect(item.masked).toBe(true);
      expect(item.value).toContain("*");
    }
    const byKey = Object.fromEntries((res.body.items as { key: string; value: string }[]).map((i) => [i.key, i.value]));
    expect(byKey.BANK_ACCOUNT).toBe("***-***-**9012");
    expect(byKey.STUDENT_ID).toBe("2********");
  });

  it("reveal=true면 원문을 보여 준다", async () => {
    insertAll();
    const res = await get("?keys=PHONE&reveal=true");
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([expect.objectContaining({ key: "PHONE", value: ROBY.PHONE, masked: false })]);
  });

  it("CUSTOM은 key가 CUSTOM, fieldId가 코드, label이 봉투의 이름이다", async () => {
    const code = `CUSTOM:${randomUUID()}`;
    insertField(code, { value: "토익 900", label: "어학 점수" }, { revision: 2 });
    const res = await get("?keys=CUSTOM&reveal=true");
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({
        fieldId: code,
        key: "CUSTOM",
        label: "어학 점수",
        category: "ETC",
        value: "토익 900",
        revision: 2,
      }),
    ]);
  });

  it("keys·category 조합으로 거른다", async () => {
    insertAll();
    const keys = async (q: string) => ((await get(q)).body.items as { key: string }[]).map((i) => i.key);
    expect(await keys("?category=CONTACT")).toEqual(["PHONE", "EMAIL", "ADDRESS"]);
    expect(await keys("?category=CONTACT&keys=NAME,PHONE")).toEqual(["PHONE"]);
    expect(await keys("?keys=BANK_ACCOUNT,NAME")).toEqual(["NAME", "BANK_ACCOUNT"]);
  });

  it("결과가 없으면 200과 빈 배열", async () => {
    const empty = await get();
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ items: [], profileRevision: 0 });
    insertAll();
    const none = await get("?category=CAREER");
    expect(none.status).toBe(200);
    expect(none.body.items).toEqual([]);
  });

  it("FORM 분류 코드는 목록에서 뺀다", async () => {
    insertField("FORM_DATE", { value: "2026-12-01" });
    insertField("NAME", { value: ROBY.NAME });
    const res = await get();
    expect((res.body.items as { fieldId: string }[]).map((i) => i.fieldId)).toEqual(["NAME"]);
  });

  it("유효기간·근거 문서·확인 시각을 돌려준다", async () => {
    const docUuid = randomUUID();
    const doc = t.db.conn
      .prepare(
        `INSERT INTO documents(document_type_code, file_ciphertext, metadata_ciphertext, public_id)
         VALUES ('ID_CARD', x'01', x'01', ?) RETURNING id`,
      )
      .get(docUuid) as { id: number };
    insertField(
      "NAME",
      { value: ROBY.NAME },
      { validUntil: "2030-01-31", sourceDocumentId: doc.id, confirmedAt: null },
    );
    const res = await get();
    expect(res.body.items[0]).toMatchObject({
      sourceDocumentId: `DOC_${docUuid}`,
      validUntil: "2030-01-31",
      // 확인한 적이 없으면 마지막 수정 시각을 쓴다.
      confirmedAt: iso(t.clock.now()),
    });
  });

  it("reveal=yes는 400", async () => {
    const res = await get("?reveal=yes");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR", details: { fields: ["reveal"] } });
  });

  it("허용하지 않은 category·keys는 400", async () => {
    expect((await get("?category=FORM")).status).toBe(400);
    expect((await get("?keys=NAME,PASSWORD")).status).toBe(400);
    expect((await get("?keys=FORM_DATE")).status).toBe(400);
  });

  it("한 행의 암호문을 다른 행에 복사하면 422", async () => {
    insertAll();
    t.db.conn
      .prepare(
        "UPDATE personal_fields SET value_ciphertext = (SELECT value_ciphertext FROM personal_fields WHERE field_code = 'NAME') WHERE field_code = 'PHONE'",
      )
      .run();
    const res = await get();
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: { code: "INTEGRITY_FAILED", message: expect.any(String) } });
    expect(JSON.stringify(res.body)).not.toContain(ROBY.NAME);
  });

  it("revision을 바꾸면 AAD가 달라 422", async () => {
    insertField("NAME", { value: ROBY.NAME });
    t.db.conn.prepare("UPDATE personal_fields SET revision = 2 WHERE field_code = 'NAME'").run();
    expect((await get()).status).toBe(422);
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const res = await get("?all=1");
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["all"] });
  });

  it("잠금 중이면 423", async () => {
    t.keys.close();
    const res = await get();
    expect(res.status).toBe(423);
    expect(res.body).toEqual({ error: { code: "VAULT_LOCKED", message: "보관함 잠금을 해제해 주세요." } });
  });

  it("세션 토큰이 없으면 401", async () => {
    const res = await request(t.app.getHttpServer()).get(URL);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("SESSION_INVALID");
  });
});
