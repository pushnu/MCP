import { writeFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { TemplateAssets } from "../src/document/template-assets.js";
import { AUTH, createTestApp, type TestApp } from "./support/test-app.js";
import { seedTemplates, TemplateFixture } from "./support/templates.js";

const URL = "/api/templates";

describe("D-01 서류 양식 목록 조회", () => {
  let t: TestApp;
  let fixture: TemplateFixture;

  beforeEach(async () => {
    fixture = new TemplateFixture();
    t = await createTestApp({ overrides: [fixture.override()], seed: seedTemplates });
  });
  afterEach(async () => {
    await t.close();
    fixture.remove();
  });

  const list = (query = "") => request(t.app.getHttpServer()).get(`${URL}${query}`).set(AUTH);

  it("세션 토큰이 없으면 401", async () => {
    const res = await request(t.app.getHttpServer()).get(URL);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("SESSION_INVALID");
  });

  it("잠금 중에도 200, 명세 예시와 같은 구조로 코드마다 최신 버전만 준다", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          templateId: "TPL_2",
          name: "참가자 정보 확인서",
          version: 2,
          format: "DOCX",
          fields: [
            { fieldKey: "participant_name", label: "참가자 이름", required: true, profileKey: "NAME" },
            { fieldKey: "participant_phone", label: "연락처", required: true, profileKey: "PHONE" },
            { fieldKey: "participant_email", label: "이메일", required: false, profileKey: "EMAIL" },
            { fieldKey: "written_date", label: "작성일", required: true, profileKey: null },
          ],
        },
        {
          templateId: "TPL_3",
          name: "휴가 신청서",
          version: 1,
          format: "DOCX",
          fields: [{ fieldKey: "applicant_name", label: "이름", required: true, profileKey: "NAME" }],
        },
      ],
    });
  });

  it("첨부 요구는 fields에 없다", async () => {
    const res = await list();
    const keys = (res.body.items[0].fields as { fieldKey: string }[]).map((f) => f.fieldKey);
    expect(keys).not.toContain("id_card_copy");
  });

  it("keyword로 양식 이름을 찾는다", async () => {
    const found = await list("?keyword=참가자");
    expect(found.status).toBe(200);
    expect(found.body.items.map((i: { templateId: string }) => i.templateId)).toEqual(["TPL_2"]);

    const none = await list(`?keyword=${encodeURIComponent("없는 양식")}`);
    expect(none.status).toBe(200);
    expect(none.body.items).toEqual([]);
  });

  it("keyword는 글자 그대로 비교한다 (%와 _는 와일드카드가 아니다)", async () => {
    const res = await list(`?keyword=${encodeURIComponent("%")}`);
    expect(res.body.items).toEqual([]);
  });

  it.each([
    ["빈 keyword", "?keyword="],
    ["101자 keyword", `?keyword=${"가".repeat(101)}`],
    ["정의되지 않은 쿼리", "?page=1"],
    ["keyword 두 번", "?keyword=a&keyword=b"],
  ])("%s는 400", async (_name, query) => {
    const res = await list(encodeURI(query));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("이전 버전 양식은 목록에 없지만 파일은 계속 읽을 수 있다 (그 양식으로 만든 초안용)", async () => {
    const res = await list();
    expect(res.body.items.map((i: { templateId: string }) => i.templateId)).not.toContain("TPL_1");

    const old = t.app.get(TemplateAssets).load("PARTICIPANT_INFO", 1);
    expect(old.docx.length).toBeGreaterThan(0);
    expect(old.labels).toEqual({ participant_name: "참가자 이름", written_date: "작성일" });
  });

  it("양식이 하나도 없으면 빈 목록", async () => {
    await t.close();
    t = await createTestApp({ overrides: [fixture.override()] });
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });
});

describe("D-01 앱 시작 때 양식 파일 검사", () => {
  let fixture: TemplateFixture;

  beforeEach(() => {
    fixture = new TemplateFixture();
  });
  afterEach(() => {
    fixture.remove();
  });

  const start = () => createTestApp({ overrides: [fixture.override()], seed: seedTemplates });

  it("모든 양식 파일이 있으면 시작한다", async () => {
    const t = await start();
    await t.close();
  });

  it("양식 DOCX 파일이 없으면 앱이 시작되지 않는다", async () => {
    fixture.remove();
    fixture.write("PARTICIPANT_INFO", [2], {});
    fixture.write("LEAVE_REQUEST", [1], {});
    await expect(start()).rejects.toThrow();
  });

  it("labels.json이 없거나 JSON이 아니면 시작되지 않는다", async () => {
    fixture.write("LEAVE_REQUEST", [1], "{not json");
    await expect(start()).rejects.toThrow();
  });

  it("labels.json에 양식 요구사항에 없는 칸 이름이 있으면 시작되지 않는다", async () => {
    fixture.write("LEAVE_REQUEST", [1], { applicant_name: "신청자", unknown_key: "모르는 칸" });
    await expect(start()).rejects.toThrow();
  });

  it("DOCX가 아닌 파일이면 시작되지 않는다", async () => {
    fixture.write("LEAVE_REQUEST", [1], {});
    writeFileSync(join(fixture.dir, "LEAVE_REQUEST", "v1.docx"), "plain text");
    await expect(start()).rejects.toThrow();
  });
});
