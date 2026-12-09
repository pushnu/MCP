import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import request from "supertest";
import { AfterCommit } from "../src/core/after-commit.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/profile/fields";

interface Item {
  fieldId?: string | null;
  key: string;
  label?: string | null;
  category: string;
  value: string;
  validUntil?: string | null;
  sourceDocumentId?: string | null;
  revision?: number | null;
}

const phone = (value = "010-1234-5678", extra: Partial<Item> = {}): Item => ({
  fieldId: null,
  key: "PHONE",
  label: "연락처",
  category: "CONTACT",
  value,
  validUntil: null,
  sourceDocumentId: null,
  revision: null,
  ...extra,
});
const school = (value = "부산대학교", extra: Partial<Item> = {}): Item => ({
  fieldId: null,
  key: "SCHOOL",
  category: "EDUCATION",
  value,
  ...extra,
});
const custom = (label: string, value: string, extra: Partial<Item> = {}): Item => ({
  fieldId: null,
  key: "CUSTOM",
  label,
  category: "ETC",
  value,
  ...extra,
});

describe("B-02 개인정보 항목 일괄 저장", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const save = (items: unknown) =>
    request(t.app.getHttpServer())
      .put(URL)
      .set(AUTH)
      .send({ items } as object);
  const list = async (query = "?reveal=true") =>
    (await request(t.app.getHttpServer()).get(`${URL}${query}`).set(AUTH)).body as {
      items: { fieldId: string; key: string; label: string; value: string; revision: number }[];
      profileRevision: number;
    };
  const fieldRows = () =>
    t.db.conn
      .prepare("SELECT field_code, revision, confirmed_at, updated_at FROM personal_fields ORDER BY field_code")
      .all();

  /** PROFILE_FIELD 자원을 고정한 승인을 만든다. */
  function insertApproval(status: string, fieldId: string): string {
    const uuid = randomUUID();
    const decided = status === "PENDING" ? null : t.clock.now();
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'DOCUMENT_DRAFT', ?, x'01', 'h', ?, ?)`,
      )
      .run(uuid, status, decided, t.clock.now() + 1800);
    t.db.conn
      .prepare(
        `INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision)
         VALUES (?, 'PROFILE_FIELD', ?, 1)`,
      )
      .run(lastInsertRowid, fieldId);
    return `APR_${uuid}`;
  }
  const approvalStatus = (id: string) =>
    (
      t.db.conn.prepare("SELECT status FROM approvals WHERE public_id = ?").get(id.slice(4)) as {
        status: string;
      }
    ).status;

  it("등록과 수정을 함께 하고 명세 예시와 같은 구조로 200", async () => {
    const first = await save([phone()]);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      items: [{ fieldId: "PHONE", key: "PHONE", revision: 1, result: "CREATED" }],
      profileRevision: 1,
      invalidatedApprovals: [],
    });

    const res = await save([phone("010-9876-5432", { fieldId: "PHONE", revision: 1 }), school()]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        { fieldId: "PHONE", key: "PHONE", revision: 2, result: "UPDATED" },
        { fieldId: "SCHOOL", key: "SCHOOL", revision: 1, result: "CREATED" },
      ],
      profileRevision: 2,
      invalidatedApprovals: [],
    });

    const after = await list();
    expect(after.profileRevision).toBe(2);
    expect(after.items.map((i) => [i.fieldId, i.value, i.revision])).toEqual([
      ["PHONE", "010-9876-5432", 2],
      ["SCHOOL", "부산대학교", 1],
    ]);
  });

  it("2건 중 1건의 revision이 다르면 409이고 나머지 1건도 저장되지 않는다", async () => {
    await save([phone(), school()]);
    const before = fieldRows();
    const res = await save([
      school("부산대학교 대학원", { fieldId: "SCHOOL", revision: 1 }),
      phone("010-9876-5432", { fieldId: "PHONE", revision: 7 }),
    ]);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: "STALE_REVISION", message: "다른 곳에서 먼저 수정된 항목이 있습니다. 다시 조회해 주세요." },
    });
    expect(fieldRows()).toEqual(before);
    expect((await list()).items.map((i) => i.value)).toEqual(["010-1234-5678", "부산대학교"]);
    expect((await list()).profileRevision).toBe(1);
  });

  it("값이 바뀌면 PENDING·APPROVED 승인이 INVALIDATED, COMPLETED는 그대로", async () => {
    await save([phone()]);
    const pending = insertApproval("PENDING", "PHONE");
    const approved = insertApproval("APPROVED", "PHONE");
    const completed = insertApproval("COMPLETED", "PHONE");
    const other = insertApproval("APPROVED", "EMAIL");

    const res = await save([phone("010-9876-5432", { fieldId: "PHONE", revision: 1 })]);
    expect(res.status).toBe(200);
    expect([...(res.body.invalidatedApprovals as string[])].sort()).toEqual([pending, approved].sort());
    expect(approvalStatus(pending)).toBe("INVALIDATED");
    expect(approvalStatus(approved)).toBe("INVALIDATED");
    expect(approvalStatus(completed)).toBe("COMPLETED");
    expect(approvalStatus(other)).toBe("APPROVED");
  });

  it("같은 값이면 UNCHANGED이고 승인 유지, 확인 시각만 바뀐다", async () => {
    await save([phone()]);
    const approved = insertApproval("APPROVED", "PHONE");
    const created = t.clock.now();
    t.clock.value += 100;

    const res = await save([phone("010-1234-5678", { fieldId: "PHONE", revision: 1 })]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [{ fieldId: "PHONE", key: "PHONE", revision: 1, result: "UNCHANGED" }],
      profileRevision: 1,
      invalidatedApprovals: [],
    });
    expect(approvalStatus(approved)).toBe("APPROVED");
    expect(fieldRows()).toEqual([
      { field_code: "PHONE", revision: 1, confirmed_at: t.clock.now(), updated_at: created },
    ]);
  });

  it("유효기간·근거 문서가 바뀌어도 UPDATED", async () => {
    const docUuid = randomUUID();
    t.db.conn
      .prepare(
        "INSERT INTO documents(document_type_code, file_ciphertext, metadata_ciphertext, public_id) VALUES ('ID_CARD', x'01', x'01', ?)",
      )
      .run(docUuid);
    await save([phone()]);
    const withDate = await save([phone(undefined, { fieldId: "PHONE", revision: 1, validUntil: "2030-01-31" })]);
    expect(withDate.body.items[0]).toMatchObject({ revision: 2, result: "UPDATED" });
    const withDoc = await save([
      phone(undefined, { fieldId: "PHONE", revision: 2, validUntil: "2030-01-31", sourceDocumentId: `DOC_${docUuid}` }),
    ]);
    expect(withDoc.body.items[0]).toMatchObject({ revision: 3, result: "UPDATED" });
    const items = (await request(t.app.getHttpServer()).get(URL).set(AUTH)).body.items;
    expect(items[0]).toMatchObject({ validUntil: "2030-01-31", sourceDocumentId: `DOC_${docUuid}` });
  });

  it("없는 근거 문서는 400", async () => {
    const res = await save([phone(undefined, { sourceDocumentId: `DOC_${randomUUID()}` })]);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(fieldRows()).toEqual([]);
  });

  it("CUSTOM 두 건이 다른 fieldId로 저장되고 이름이 DB에 평문으로 없다", async () => {
    const res = await save([custom("어학 점수", "토익 900"), custom("봉사 시간", "120시간")]);
    expect(res.status).toBe(200);
    const [a, b] = res.body.items as { fieldId: string; key: string; result: string }[];
    expect(a!.fieldId).toMatch(/^CUSTOM:[0-9a-f-]{36}$/);
    expect(b!.fieldId).toMatch(/^CUSTOM:[0-9a-f-]{36}$/);
    expect(a!.fieldId).not.toBe(b!.fieldId);
    expect([a!.key, a!.result, b!.key, b!.result]).toEqual(["CUSTOM", "CREATED", "CUSTOM", "CREATED"]);

    const items = (await list()).items;
    expect(items).toHaveLength(2);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "어학 점수", value: "토익 900" }),
        expect.objectContaining({ label: "봉사 시간", value: "120시간" }),
      ]),
    );

    t.db.conn.pragma("wal_checkpoint(TRUNCATE)");
    const dir = dirname(t.db.conn.name);
    const bytes = Buffer.concat(readdirSync(dir).map((name) => readFileSync(join(dir, name))));
    for (const text of ["어학 점수", "봉사 시간", "토익 900", "120시간"])
      expect(bytes.includes(Buffer.from(text))).toBe(false);
  });

  it("CUSTOM 이름을 바꾸면 UPDATED이고 같은 fieldId를 유지한다", async () => {
    const created = await save([custom("어학 점수", "토익 900")]);
    const fieldId = created.body.items[0].fieldId as string;
    const res = await save([custom("영어 점수", "토익 900", { fieldId, revision: 1 })]);
    expect(res.body.items).toEqual([{ fieldId, key: "CUSTOM", revision: 2, result: "UPDATED" }]);
    expect((await list()).items).toEqual([expect.objectContaining({ fieldId, label: "영어 점수" })]);
  });

  it("PHONE을 채우면 커밋 뒤 누락 재계산(recheckOpen)을 부른다", async () => {
    const recheck = vi.fn(() => {
      // 커밋 뒤에 불려야 저장된 값을 읽을 수 있다.
      expect(t.db.conn.inTransaction).toBe(false);
      expect(t.db.conn.prepare("SELECT count(*) AS n FROM personal_fields").get()).toEqual({ n: 1 });
    });
    t.app.get(AfterCommit).register("recheckOpen", recheck);
    expect((await save([phone()])).status).toBe(200);
    expect(recheck).toHaveBeenCalledTimes(1);
    // 바뀐 것이 없으면 다시 계산하지 않는다.
    await save([phone(undefined, { fieldId: "PHONE", revision: 1 })]);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("이미 있는 키를 새로 등록하거나 요청 안에서 키가 겹치면 409 DUPLICATE_FIELD_KEY", async () => {
    await save([phone()]);
    const exists = await save([school(), phone("010-0000-0000")]);
    expect(exists.status).toBe(409);
    expect(exists.body.error.code).toBe("DUPLICATE_FIELD_KEY");
    expect((await list()).items.map((i) => i.key)).toEqual(["PHONE"]);

    const twice = await save([school(), school("다른 학교")]);
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe("DUPLICATE_FIELD_KEY");
  });

  it("값 형식(PHONE·EMAIL·BIRTH_DATE)이 틀리면 400", async () => {
    for (const item of [
      phone("12345"),
      phone("010-1234-567a"),
      { key: "EMAIL", category: "CONTACT", value: "roby.example.com" },
      { key: "EMAIL", category: "CONTACT", value: "roby@" },
      { key: "BIRTH_DATE", category: "BASIC", value: "2003-02-30" },
      { key: "BIRTH_DATE", category: "BASIC", value: "2003.04.05" },
    ]) {
      const res = await save([item]);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR", details: { fields: ["items[0].value"] } });
    }
    expect(fieldRows()).toEqual([]);
  });

  it("정해진 키의 분류가 다르면 400 (계좌번호는 FINANCE)", async () => {
    const res = await save([{ key: "BANK_ACCOUNT", category: "ETC", value: "123-456-789012" }]);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["items[0].category"] });
    expect((await save([{ key: "BANK_ACCOUNT", category: "FINANCE", value: "123-456-789012" }])).status).toBe(200);
  });

  it("fieldId와 key가 맞지 않으면 400", async () => {
    await save([phone()]);
    const res = await save([
      { fieldId: "PHONE", key: "EMAIL", category: "CONTACT", value: "roby@example.com", revision: 1 },
    ]);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["items[0].fieldId"] });
  });

  it("없는 fieldId를 수정하면 409 STALE_REVISION", async () => {
    const res = await save([phone(undefined, { fieldId: "PHONE", revision: 1 })]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STALE_REVISION");
  });

  it("CUSTOM에 이름이 없거나, 수정에 revision이 없거나, 개수가 범위를 벗어나면 400", async () => {
    for (const items of [
      [custom("", "값")],
      [{ key: "CUSTOM", category: "ETC", value: "값" }],
      [phone(undefined, { fieldId: "PHONE" })],
      [],
      Array.from({ length: 51 }, (_, i) => custom(`항목${i}`, "값")),
      [phone("")],
      [{ ...phone(), key: "FORM_DATE" }],
      [{ ...phone(), validUntil: "2030-02-30" }],
      "not-array",
    ]) {
      const res = await save(items);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect(fieldRows()).toEqual([]);
  });

  it("오류 응답에 값이 없다", async () => {
    const res = await save([phone("010-1234-567a")]);
    expect(JSON.stringify(res.body)).not.toContain("010-1234-567a");
  });

  it("정의되지 않은 본문 필드는 400", async () => {
    const top = await request(t.app.getHttpServer())
      .put(URL)
      .set(AUTH)
      .send({ items: [phone()], force: true });
    expect(top.status).toBe(400);
    expect(top.body.error.details).toEqual({ fields: ["force"] });
    const nested = await save([{ ...phone(), memo: "x" }]);
    expect(nested.status).toBe(400);
    expect(fieldRows()).toEqual([]);
  });

  it("정의되지 않은 쿼리는 400", async () => {
    const res = await request(t.app.getHttpServer())
      .put(`${URL}?dryRun=true`)
      .set(AUTH)
      .send({ items: [phone()] });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ fields: ["dryRun"] });
  });

  it("잠금 중이면 423", async () => {
    t.keys.close();
    const res = await save([phone()]);
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe("VAULT_LOCKED");
  });

  it("세션 토큰이 없으면 401", async () => {
    const res = await request(t.app.getHttpServer())
      .put(URL)
      .send({ items: [phone()] });
    expect(res.status).toBe(401);
  });
});
