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

export interface DraftRow {
  id: number;
  publicId: string;
  templateRowId: number;
  analysisRowId: number | null;
  analysisUuid: string | null;
  approvalUuid: string | null;
  status: "CREATED" | "EXPORTED";
  input: DraftInputEnvelope;
  createdAt: number;
}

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

  /**
   * 초안 하나. 없으면 null. 입력 봉투가 열리지 않으면 422(FieldCrypto).
   * 분석·승인 public_id는 그 표에서 읽기만 한다.
   */
  find(uuid: string): DraftRow | null {
    const r = this.db.conn
      .prepare(
        `SELECT d.id, d.public_id, d.template_id, d.analysis_id, d.status, d.input_ciphertext, d.created_at,
                a.public_id AS analysis_uuid, p.public_id AS approval_uuid
           FROM form_drafts d
           LEFT JOIN analyses a ON a.id = d.analysis_id
           LEFT JOIN approvals p ON p.id = d.approval_id
          WHERE d.public_id = ?`,
      )
      .get(uuid) as
      | {
          id: number;
          public_id: string;
          template_id: number;
          analysis_id: number | null;
          status: "CREATED" | "EXPORTED";
          input_ciphertext: Buffer | null;
          created_at: number;
          analysis_uuid: string | null;
          approval_uuid: string | null;
        }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      publicId: r.public_id,
      templateRowId: r.template_id,
      analysisRowId: r.analysis_id,
      analysisUuid: r.analysis_uuid,
      approvalUuid: r.approval_uuid,
      status: r.status,
      input:
        r.input_ciphertext === null
          ? { fields: [] }
          : this.crypto.openJson<DraftInputEnvelope>(r.input_ciphertext, draftInputAad(r.public_id)),
      createdAt: r.created_at,
    };
  }

  /** 내보내기 이력. 최신순 */
  exports(draft: { id: number; publicId: string }): { fileName: string; exportedAt: number }[] {
    const rows = this.db.conn
      .prepare(
        "SELECT file_name_ciphertext, exported_at FROM draft_exports WHERE draft_id = ? ORDER BY exported_at DESC, id DESC",
      )
      .all(draft.id) as { file_name_ciphertext: Buffer; exported_at: number }[];
    return rows.map((r) => ({
      fileName: this.crypto.open(r.file_name_ciphertext, draftExportNameAad(draft.publicId)).toString("utf8"),
      exportedAt: r.exported_at,
    }));
  }

  /** 저장한 DOCX. 열리지 않으면 422(FieldCrypto) */
  file(draft: { id: number; publicId: string }): Buffer {
    const r = this.db.conn.prepare("SELECT file_ciphertext FROM form_drafts WHERE id = ?").get(draft.id) as
      { file_ciphertext: Buffer | null } | undefined;
    if (!r?.file_ciphertext) throw new Error("draft file is missing");
    return this.crypto.open(r.file_ciphertext, draftFileAad(draft.publicId));
  }

  /** 내보내기 이력을 남기고 상태를 EXPORTED로 바꾼다. Db.tx 안에서 부른다. */
  recordExport(draft: { id: number; publicId: string }, fileName: string, now: number): void {
    this.db.conn
      .prepare("INSERT INTO draft_exports(draft_id, file_name_ciphertext, exported_at) VALUES (?, ?, ?)")
      .run(draft.id, this.crypto.seal(fileName, draftExportNameAad(draft.publicId)), now);
    this.db.conn.prepare("UPDATE form_drafts SET status = 'EXPORTED', updated_at = ? WHERE id = ?").run(now, draft.id);
  }
}
