import { randomUUID } from "node:crypto";
import request from "supertest";
import { AfterCommit } from "../src/core/after-commit.js";
import { ExecutionService } from "../src/core/execution.service.js";
import { FieldCrypto } from "../src/core/field-crypto.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";

const URL = "/api/profile/fields";
const ROBY_PHONE = "010-1234-5678";

describe("B-03 개인정보 항목 삭제", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
    t.unlock();
  });
  afterEach(async () => {
    await t.close();
  });

  const http = () => request(t.app.getHttpServer());
  const remove = (fieldId: string, query = "?revision=1") =>
    http()
      .delete(`${URL}/${encodeURIComponent(fieldId)}${query}`)
      .set(AUTH);
  const save = (items: object[]) => http().put(URL).set(AUTH).send({ items });
  const phoneItem = (value = ROBY_PHONE) => ({ key: "PHONE", category: "CONTACT", value });
  const count = (sql: string, ...params: unknown[]) => (t.db.conn.prepare(sql).get(...params) as { n: number }).n;

  /** PROFILE_FIELD 자원을 고정한 승인. 시험 시각과 관계없이 만료되지 않게 실제 시각으로 만료를 잡는다. */
  function insertApproval(status: string, fieldId: string): string {
    const uuid = randomUUID();
    const scope = t.app.get(FieldCrypto).sealJson({ fields: [fieldId] }, `approvals|${uuid}|1|scope`);
    const { lastInsertRowid } = t.db.conn
      .prepare(
        `INSERT INTO approvals(public_id, action_type, status, scope_ciphertext, scope_hash, decided_at, expires_at)
         VALUES (?, 'DOCUMENT_DRAFT', ?, ?, 'h', unixepoch(), unixepoch() + 1800)`,
      )
      .run(uuid, status, scope);
    t.db.conn
      .prepare(
        `INSERT INTO approval_resources(approval_id, resource_type, resource_id, resource_revision)
         VALUES (?, 'PROFILE_FIELD', ?, 1)`,
      )
      .run(lastInsertRowid, fieldId);
    return uuid;
  }

  it("삭제하면 200이고 명세 예시와 같은 구조다", async () => {
    await save([phoneItem()]);
    const res = await remove("PHONE");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ fieldId: "PHONE", deleted: true, profileRevision: 2, invalidatedApprovals: [] });
    expect(count("SELECT count(*) AS n FROM personal_fields")).toBe(0);
    expect((await http().get(URL).set(AUTH)).body.items).toEqual([]);
  });

  it("삭제 후 같은 키를 다시 등록해도 이전 승인은 실행되지 않는다", async () => {
    await save([phoneItem()]);
    const approval = insertApproval("APPROVED", "PHONE");
    const res = await remove("PHONE");
    expect(res.body.invalidatedApprovals).toEqual([`APR_${approval}`]);

    const again = await save([phoneItem("010-9876-5432")]);
    expect(again.body.items).toEqual([{ fieldId: "PHONE", key: "PHONE", revision: 1, result: "CREATED" }]);

    const run = vi.fn(() => ({ status: 201, body: {} }));
    expect(() =>
      t.app
        .get(ExecutionService)
        .execute(
          { approvalId: approval, operationId: randomUUID(), actionType: "DOCUMENT_DRAFT" },
          { verify: () => {}, run },
        ),
    ).toThrow(expect.objectContaining({ code: "STALE_APPROVAL" }));
    expect(run).not.toHaveBeenCalled();
  });

  it("삭제 후에도 기존 초안의 값은 그대로다", async () => {
    await save([phoneItem()]);
    const template = t.db.conn
      .prepare("INSERT INTO form_templates(code, version, title) VALUES ('TEST_FORM', 1, '시험 양식') RETURNING id")
      .get() as { id: number };
    const input = t.app.get(FieldCrypto).sealJson({ PHONE: ROBY_PHONE }, "form_drafts|x|1|input");
    t.db.conn.prepare("INSERT INTO form_drafts(template_id, input_ciphertext) VALUES (?, ?)").run(template.id, input);
    const before = t.db.conn.prepare("SELECT * FROM form_drafts").all();

    expect((await remove("PHONE")).status).toBe(200);
    expect(t.db.conn.prepare("SELECT * FROM form_drafts").all()).toEqual(before);
  });

  it("CUSTOM이면 field_types 행도 지운다", async () => {
    const created = await save([{ key: "CUSTOM", label: "어학 점수", category: "ETC", value: "토익 900" }]);
    const fieldId = created.body.items[0].fieldId as string;
    expect(count("SELECT count(*) AS n FROM field_types WHERE code = ?", fieldId)).toBe(1);
    const res = await remove(fieldId);
    expect(res.status).toBe(200);
    expect(res.body.fieldId).toBe(fieldId);
    expect(count("SELECT count(*) AS n FROM field_types WHERE code = ?", fieldId)).toBe(0);
    // 정해진 키의 field_types는 지우지 않는다.
    await save([phoneItem()]);
    await remove("PHONE");
    expect(count("SELECT count(*) AS n FROM field_types WHERE code = 'PHONE'")).toBe(1);
  });

  it("커밋 뒤 누락 재계산(recheckOpen)을 부른다", async () => {
    await save([phoneItem()]);
    const recheck = vi.fn(() => {
      expect(t.db.conn.inTransaction).toBe(false);
      expect(count("SELECT count(*) AS n FROM personal_fields")).toBe(0);
    });
    t.app.get(AfterCommit).register("recheckOpen", recheck);
    expect((await remove("PHONE")).status).toBe(200);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("없는 fieldId는 404", async () => {
    for (const id of ["PHONE", "CUSTOM:7f3a1c52-8d0e-4b6a-9c41-2e5f80a7d913", "FORM_DATE", "UNKNOWN"]) {
      const res = await remove(id);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
  });

  it("다른 revision은 409이고 지우지 않는다", async () => {
    await save([phoneItem()]);
    const approval = insertApproval("APPROVED", "PHONE");
    const res = await remove("PHONE", "?revision=2");
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: "STALE_REVISION", message: "항목이 이미 변경되었습니다. 다시 조회해 주세요." },
    });
    expect(count("SELECT count(*) AS n FROM personal_fields")).toBe(1);
    expect(count("SELECT count(*) AS n FROM approvals WHERE public_id = ? AND status = 'APPROVED'", approval)).toBe(1);
    expect(count("SELECT value AS n FROM app_counters WHERE name = 'profile'")).toBe(1);
  });

  it("revision이 없거나 정수가 아니면 400", async () => {
    await save([phoneItem()]);
    for (const query of ["", "?revision=0", "?revision=abc", "?revision=1.5"]) {
      const res = await remove("PHONE", query);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR", details: { fields: ["revision"] } });
    }
  });

  it("정의되지 않은 쿼리·본문 필드는 400", async () => {
    await save([phoneItem()]);
    const query = await remove("PHONE", "?revision=1&force=1");
    expect(query.status).toBe(400);
    expect(query.body.error.details).toEqual({ fields: ["force"] });
    const body = await http().delete(`${URL}/PHONE?revision=1`).set(AUTH).send({ reason: "x" });
    expect(body.status).toBe(400);
    expect(body.body.error.details).toEqual({ fields: ["reason"] });
    expect(count("SELECT count(*) AS n FROM personal_fields")).toBe(1);
  });

  it("잠금 중이면 423", async () => {
    await save([phoneItem()]);
    t.keys.close();
    const res = await remove("PHONE");
    expect(res.status).toBe(423);
    expect(count("SELECT count(*) AS n FROM personal_fields")).toBe(1);
  });

  it("세션 토큰이 없으면 401", async () => {
    const res = await http().delete(`${URL}/PHONE?revision=1`);
    expect(res.status).toBe(401);
  });
});
