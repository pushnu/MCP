import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { previewAad } from "./analysis-preview.repository.js";

export type AnalysisStatus = "QUEUED" | "PROCESSING" | "SUCCEEDED" | "FAILED";
export type AnalysisErrorCode =
  "AI_PROVIDER_ERROR" | "AI_RESPONSE_INVALID" | "VAULT_LOCKED" | "INTERRUPTED" | "INTERNAL_ERROR";

/** analyses.result_ciphertext 안의 봉투. C-05가 읽는다. */
export interface AnalysisResultEnvelope {
  summary: string | null;
  infoRequirements: {
    requirementId: string;
    key: string | null;
    label: string;
    required: boolean;
    evidence: { blockId: string; quote: string };
  }[];
  documentRequirements: {
    requirementId: string;
    name: string;
    docType: string;
    required: boolean;
    templateId: string | null;
    evidence: { blockId: string; quote: string };
  }[];
  /** 이 분석이 만들었거나 같은 내용으로 이미 있던 후보의 public_id */
  candidateIds: string[];
  uncertainties: { target: string; reason: string }[];
}

/** AAD = "analyses|public_id|1|result" */
export const resultAad = (publicId: string): string => `analyses|${publicId}|1|result`;

export interface PreviewRow {
  id: number;
  publicId: string;
  sourceRowId: number;
  payloadHash: string;
  expiresAt: number;
}

export interface AnalysisRow {
  id: number;
  publicId: string;
  sourceRowId: number;
  status: AnalysisStatus;
  result: AnalysisResultEnvelope | null;
  /** analyses.template_id (분석이 찾은 양식의 행 번호) */
  templateRowId: number | null;
  errorCode: string | null;
  createdAt: number;
  completedAt: number | null;
}

export interface ClaimedAnalysis {
  id: number;
  publicId: string;
  sourceRowId: number;
  previewPublicId: string;
  timeZone: string;
}

@Injectable()
export class AnalysisRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  findPreview(publicId: string): PreviewRow | null {
    const r = this.db.conn
      .prepare("SELECT id, public_id, source_id, payload_hash, expires_at FROM analysis_previews WHERE public_id = ?")
      .get(publicId) as
      { id: number; public_id: string; source_id: number; payload_hash: string; expires_at: number } | undefined;
    return r
      ? {
          id: r.id,
          publicId: r.public_id,
          sourceRowId: r.source_id,
          payloadHash: r.payload_hash,
          expiresAt: r.expires_at,
        }
      : null;
  }

  /** 미리보기에 저장한 전송 바이트 */
  previewPayload(previewPublicId: string): Buffer {
    const r = this.db.conn
      .prepare("SELECT payload_ciphertext FROM analysis_previews WHERE public_id = ?")
      .get(previewPublicId) as { payload_ciphertext: Buffer };
    return this.crypto.open(r.payload_ciphertext, previewAad(previewPublicId));
  }

  /** 같은 미리보기로 이미 분석했으면 false (preview_id UNIQUE) */
  insert(a: { publicId: string; sourceRowId: number; previewRowId: number; timeZone: string; now: number }): boolean {
    try {
      this.db.conn
        .prepare("INSERT INTO analyses(public_id, source_id, preview_id, time_zone, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(a.publicId, a.sourceRowId, a.previewRowId, a.timeZone, a.now);
      return true;
    } catch (e) {
      if ((e as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") return false;
      throw e;
    }
  }

  /** QUEUED → PROCESSING. 이미 다른 상태면 null */
  claim(publicId: string): ClaimedAnalysis | null {
    return this.db.tx(() => {
      const r = this.db.conn
        .prepare(
          `SELECT a.id, a.public_id, a.source_id, p.public_id AS preview_public_id, a.time_zone
             FROM analyses a JOIN analysis_previews p ON p.id = a.preview_id
            WHERE a.public_id = ? AND a.status = 'QUEUED'`,
        )
        .get(publicId) as
        { id: number; public_id: string; source_id: number; preview_public_id: string; time_zone: string } | undefined;
      if (!r) return null;
      this.db.conn.prepare("UPDATE analyses SET status = 'PROCESSING' WHERE id = ?").run(r.id);
      return {
        id: r.id,
        publicId: r.public_id,
        sourceRowId: r.source_id,
        previewPublicId: r.preview_public_id,
        timeZone: r.time_zone,
      };
    });
  }

  /** 아직 끝나지 않은 분석만 FAILED로 바꾼다. 오류 코드만 남기고 내용은 남기지 않는다. */
  fail(id: number, code: AnalysisErrorCode, now: number): void {
    this.db.conn
      .prepare(
        "UPDATE analyses SET status = 'FAILED', error_code = ?, completed_at = ? WHERE id = ? AND status IN ('QUEUED', 'PROCESSING')",
      )
      .run(code, now, id);
  }

  /** PROCESSING인 분석을 SUCCEEDED로 바꾼다. Db.tx 안에서 부른다. 이미 끝났으면 false */
  complete(a: ClaimedAnalysis, result: AnalysisResultEnvelope, templateRowId: number | null, now: number): boolean {
    const { changes } = this.db.conn
      .prepare(
        `UPDATE analyses SET status = 'SUCCEEDED', result_ciphertext = ?, template_id = ?, completed_at = ?
          WHERE id = ? AND status = 'PROCESSING'`,
      )
      .run(this.crypto.sealJson(result, resultAad(a.publicId)), templateRowId, now, a.id);
    return changes === 1;
  }

  /** C-05: 분석 한 건. 결과는 SUCCEEDED일 때만 연다. */
  find(publicId: string): AnalysisRow | null {
    const r = this.db.conn
      .prepare(
        "SELECT id, public_id, source_id, status, template_id, result_ciphertext, error_code, created_at, completed_at FROM analyses WHERE public_id = ?",
      )
      .get(publicId) as
      | {
          id: number;
          public_id: string;
          source_id: number;
          status: AnalysisStatus;
          template_id: number | null;
          result_ciphertext: Buffer | null;
          error_code: string | null;
          created_at: number;
          completed_at: number | null;
        }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      publicId: r.public_id,
      sourceRowId: r.source_id,
      status: r.status,
      result:
        r.status === "SUCCEEDED" && r.result_ciphertext
          ? this.crypto.openJson<AnalysisResultEnvelope>(r.result_ciphertext, resultAad(r.public_id))
          : null,
      templateRowId: r.template_id,
      errorCode: r.error_code,
      createdAt: r.created_at,
      completedAt: r.completed_at,
    };
  }

  /**
   * 이름이 같은 최신 양식(form_templates.title, version이 가장 큰 것).
   * DocumentModule(D-01)이 생기면 그 Service 호출로 바꾼다. 지금은 읽기만 한다.
   */
  latestTemplateByTitle(title: string): number | null {
    const r = this.db.conn
      .prepare("SELECT id FROM form_templates WHERE title = ? ORDER BY version DESC, id DESC LIMIT 1")
      .get(title) as { id: number } | undefined;
    return r?.id ?? null;
  }
}
