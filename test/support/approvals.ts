import request from "supertest";
import { AUTH, type TestApp } from "./test-app.js";

export const DRAFT_MAPPINGS = [
  { fieldKey: "participant_name", profileFieldId: "NAME" },
  { fieldKey: "participant_phone", profileFieldId: "PHONE" },
  { fieldKey: "participant_email", profileFieldId: "EMAIL" },
];

/** 가상 인물 김로비의 이름·연락처·이메일을 저장한다. */
export async function saveDemoProfile(t: TestApp): Promise<void> {
  const values: [string, string, string][] = [
    ["NAME", "BASIC", "김로비"],
    ["PHONE", "CONTACT", "010-0000-0000"],
    ["EMAIL", "CONTACT", "roby@example.test"],
  ];
  const items = values.map(([key, category, value]) => ({
    fieldId: null,
    key,
    label: null,
    category,
    value,
    validUntil: null,
    sourceDocumentId: null,
    revision: null,
  }));
  const res = await request(t.app.getHttpServer()).put("/api/profile/fields").set(AUTH).send({ items });
  if (res.status !== 200) throw new Error(`profile save ${res.status}`);
}

/**
 * 참가자 정보 확인서(TPL_2) 초안 승인 요청을 만든다(seedTemplates·TemplateFixture 필요).
 * 응답 본문을 돌려준다.
 */
export async function createDraftApproval(
  t: TestApp,
  purpose = "직무교육 참가자 정보 확인서 작성",
): Promise<{ approvalId: string; scopeHash: string; expiresAt: string } & Record<string, unknown>> {
  const res = await request(t.app.getHttpServer())
    .post("/api/approvals")
    .set(AUTH)
    .send({
      actionType: "DOCUMENT_DRAFT",
      purpose,
      target: { templateId: "TPL_2", fieldMappings: DRAFT_MAPPINGS, documentIds: [] },
    });
  if (res.status !== 201) throw new Error(`approval create ${res.status}`);
  return res.body;
}
