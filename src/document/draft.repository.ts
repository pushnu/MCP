import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";

/** form_drafts.input_ciphertext: 칸별 입력 값과 근거 항목 */
export interface DraftInputEnvelope {
  fields: { fieldKey: string; value: string; profileFieldId: string; revision: number }[];
}

/** AAD = "form_drafts|public_id|1|칸". 초안은 버전이 없어 1을 쓴다. */
export const draftInputAad = (publicId: string): string => `form_drafts|${publicId}|1|input`;
export const draftFileAad = (publicId: string): string => `form_drafts|${publicId}|1|file`;
/** draft_exports.file_name_ciphertext. 내보내기 행에는 public_id가 없어 초안의 public_id를 쓴다(D-05가 쓴다). */
export const draftExportNameAad = (draftPublicId: string): string => `draft_exports|${draftPublicId}|1|file_name`;

/** 초안 저장(form_drafts). SQL과 암호화 변환만 맡는다. */
@Injectable()
export class DraftRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /**
   * 새 초안을 넣는다. Db.tx 안에서 부른다.
   * approval_id는 approvals에서 public_id로 찾는다(ApprovalModule이 DocumentModule을 가져오므로 Service를 부를 수 없다. 읽기만 한다).
   */
  insert(d: {
    publicId: string;
    templateRowId: number;
    analysisRowId: number | null;
    approvalUuid: string;
    input: DraftInputEnvelope;
    file: Buffer;
    now: number;
  }): void {
    this.db.conn
      .prepare(
        `INSERT INTO form_drafts(public_id, template_id, analysis_id, approval_id, status, input_ciphertext,
                file_ciphertext, created_at, updated_at)
         VALUES (?, ?, ?, (SELECT id FROM approvals WHERE public_id = ?), 'CREATED', ?, ?, ?, ?)`,
      )
      .run(
        d.publicId,
        d.templateRowId,
        d.analysisRowId,
        d.approvalUuid,
        this.crypto.sealJson(d.input, draftInputAad(d.publicId)),
        this.crypto.seal(d.file, draftFileAad(d.publicId)),
        d.now,
        d.now,
      );
  }
}
