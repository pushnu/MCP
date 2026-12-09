import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Db } from "../../src/core/db.js";
import { TEMPLATE_DIR } from "../../src/document/template-assets.js";
import { sampleFiles } from "./files.js";

/**
 * 시연용 양식(N-01)이 아직 없어 시험에서만 쓰는 가상 양식. 참가자 정보 확인서 v2는 명세(D-02) 예시와 같은
 * 입력 3개(이름·연락처·이메일)와 첨부 1개(사전 과제)를 요구한다.
 * PARTICIPANT_INFO v1·v2(최신), LEAVE_REQUEST v1. 행 번호는 각각 1, 2, 3이다.
 */
export const TEMPLATE_ROWS = {
  participantV1: 1,
  participantV2: 2,
  leave: 3,
} as const;

export const PARTICIPANT_LABELS = {
  participant_name: "참가자 이름",
  written_date: "작성일",
  pre_assignment: "사전 과제 파일",
};

/** 임시 양식 폴더. assets/templates/<code>/v<version>.docx와 labels.json 구조를 만든다. */
export class TemplateFixture {
  readonly dir = mkdtempSync(join(tmpdir(), "roby-templates-"));

  constructor() {
    this.write("PARTICIPANT_INFO", [1, 2], PARTICIPANT_LABELS);
    this.write("LEAVE_REQUEST", [1], {});
  }

  write(code: string, versions: number[], labels: object | string): void {
    mkdirSync(join(this.dir, code), { recursive: true });
    for (const v of versions) writeFileSync(join(this.dir, code, `v${v}.docx`), sampleFiles.docx(`${code} v${v}`));
    writeFileSync(join(this.dir, code, "labels.json"), typeof labels === "string" ? labels : JSON.stringify(labels));
  }

  /** createTestApp의 overrides에 넣는다. */
  override(): [symbol, string] {
    return [TEMPLATE_DIR, this.dir];
  }

  remove(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** 가상 양식과 요구사항 행을 넣는다. createTestApp의 seed로 쓴다. */
export function seedTemplates(db: Db): void {
  const tpl = db.conn.prepare("INSERT INTO form_templates(id, code, version, title) VALUES (?, ?, ?, ?)");
  tpl.run(TEMPLATE_ROWS.participantV1, "PARTICIPANT_INFO", 1, "참가자 정보 확인서");
  tpl.run(TEMPLATE_ROWS.participantV2, "PARTICIPANT_INFO", 2, "참가자 정보 확인서");
  tpl.run(TEMPLATE_ROWS.leave, "LEAVE_REQUEST", 1, "휴가 신청서");

  const field = db.conn.prepare(
    "INSERT INTO form_requirements(template_id, target_key, field_code, is_required) VALUES (?, ?, ?, ?)",
  );
  const attachment = db.conn.prepare(
    `INSERT INTO form_requirements(template_id, target_key, document_type_code, is_required, max_issue_age_days)
     VALUES (?, ?, ?, ?, ?)`,
  );
  field.run(TEMPLATE_ROWS.participantV1, "participant_name", "NAME", 1);
  field.run(TEMPLATE_ROWS.participantV1, "written_date", "FORM_DATE", 1);

  field.run(TEMPLATE_ROWS.participantV2, "participant_name", "NAME", 1);
  field.run(TEMPLATE_ROWS.participantV2, "participant_phone", "PHONE", 1);
  field.run(TEMPLATE_ROWS.participantV2, "participant_email", "EMAIL", 1);
  field.run(TEMPLATE_ROWS.participantV2, "written_date", "FORM_DATE", 1);
  attachment.run(TEMPLATE_ROWS.participantV2, "pre_assignment", "ASSIGNMENT", 1, null);

  field.run(TEMPLATE_ROWS.leave, "applicant_name", "NAME", 1);
}
