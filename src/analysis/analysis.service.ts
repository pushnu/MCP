import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { SourceService } from "../source/source.service.js";
import { toZonedIso } from "../calendar/time.js";
import { AnalysisRepository, type AnalysisResultEnvelope } from "./analysis.repository.js";
import { CandidateRepository } from "./candidate.repository.js";
import { AnalysisRunner } from "./analysis.runner.js";
import type { CreateAnalysisDto } from "./dto/create-analysis.dto.js";
import type { AnalysisResponse, CreateAnalysisResponse } from "./responses.js";

export const DEFAULT_TIME_ZONE = "Asia/Seoul";

/** FAILED의 error.message. 코드만 저장하므로 여기서 문장을 붙인다. */
const ERROR_MESSAGES: Record<string, string> = {
  AI_PROVIDER_ERROR:
    "AI 호출에 실패했습니다. 이 PC에 Ollama(ollama.com)를 설치해 켜 두세요. 처음 쓸 때는 AI 모델(수 GB)을 자동으로 받느라 몇 분 걸리니 잠시 뒤 다시 시도해 주세요.",
  AI_RESPONSE_INVALID: "AI 응답을 해석하지 못했습니다. 다시 시도하거나 더 큰 모델로 바꿔 주세요.",
  VAULT_LOCKED: "분석 중 보관함이 잠겨 중단되었습니다.",
  INTERRUPTED: "앱이 종료되어 분석이 중단되었습니다.",
  INTERNAL_ERROR: "분석 결과를 저장하지 못했습니다.",
};

/** DEADLINE·REMINDER는 DB에 [t, t+60초)로 두고 API에는 end=null로 준다(01 설계 7장). */
const POINT_KINDS = new Set(["DEADLINE", "REMINDER"]);

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

@Injectable()
export class AnalysisService {
  constructor(
    @Inject(AnalysisRepository) private readonly repo: AnalysisRepository,
    @Inject(AnalysisRunner) private readonly runner: AnalysisRunner,
    @Inject(CandidateRepository) private readonly candidates: CandidateRepository,
    @Inject(SourceService) private readonly sources: SourceService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** C-04 요청 분석 실행. 접수만 하고 202로 돌려준다. 실행은 AnalysisRunner가 한다. */
  enqueue(dto: CreateAnalysisDto): CreateAnalysisResponse {
    if (!dto.confirmTransfer) throw new ApiError(403, "TRANSFER_NOT_CONFIRMED", "외부 전송을 확인해 주세요.");
    const source = this.sources.blocksForAnalysis(dto.sourceId);
    const preview = this.repo.findPreview(fromApiId("PRV", dto.previewId));
    if (!preview || preview.sourceRowId !== source.sourceRowId)
      throw new ApiError(404, "NOT_FOUND", "미리보기를 찾을 수 없습니다.");
    const now = this.clock.now();
    if (now >= preview.expiresAt)
      throw new ApiError(409, "PREVIEW_EXPIRED", "미리보기가 만료되었습니다. 다시 확인해 주세요.");
    if (dto.payloadHash !== preview.payloadHash)
      throw new ApiError(409, "PAYLOAD_MISMATCH", "확인한 전송 내용과 다릅니다. 다시 확인해 주세요.");

    const publicId = randomUUID();
    const analysisId = toApiId("ANL", publicId);
    this.db.tx(() => {
      const inserted = this.repo.insert({
        publicId,
        sourceRowId: source.sourceRowId,
        previewRowId: preview.id,
        timeZone: dto.timeZone ?? DEFAULT_TIME_ZONE,
        now,
      });
      if (!inserted) throw new ApiError(409, "ANALYSIS_IN_PROGRESS", "이 미리보기로 이미 분석했습니다.");
      this.audit.write({
        actor: "USER",
        channel: "HTTP",
        action: "AI_TRANSFER",
        result: "SUCCEEDED",
        targetType: "ANALYSIS",
        targetId: analysisId,
      });
    });
    this.runner.schedule(publicId);
    return { analysisId, status: "QUEUED", sourceId: toApiId("SRC", source.sourceUuid), createdAt: toIsoSeconds(now) };
  }

  /**
   * D-02 준비 상태 확인에 쓰는 분석 정보. 없으면 404.
   * 결과는 SUCCEEDED일 때만 있다(그 밖이면 documentRequirements는 빈 배열).
   */
  forPreparation(analysisId: string): {
    rowId: number;
    status: string;
    templateRowId: number | null;
    documentRequirements: AnalysisResultEnvelope["documentRequirements"];
  } {
    const a = this.repo.find(fromApiId("ANL", analysisId));
    if (!a) throw new ApiError(404, "NOT_FOUND", "분석을 찾을 수 없습니다.");
    return {
      rowId: a.id,
      status: a.status,
      templateRowId: a.templateRowId,
      documentRequirements: a.result?.documentRequirements ?? [],
    };
  }

  /** C-05 분석 결과 조회. 실패도 200에 error로 알린다. 후보는 지금 값을 읽는다. */
  get(analysisId: string): AnalysisResponse {
    const a = this.repo.find(fromApiId("ANL", analysisId));
    if (!a) throw new ApiError(404, "NOT_FOUND", "분석을 찾을 수 없습니다.");
    const source = this.sources.contentHash(a.sourceRowId);
    const r = a.result;
    return {
      analysisId: toApiId("ANL", a.publicId),
      status: a.status,
      sourceId: toApiId("SRC", source.sourceUuid),
      sourceContentHash: source.contentHash,
      summary: r?.summary ?? null,
      infoRequirements: r?.infoRequirements ?? [],
      documentRequirements: r?.documentRequirements ?? [],
      eventCandidates: this.candidates.findSummaries(r?.candidateIds ?? []).map((c) => ({
        candidateId: toApiId("CND", c.publicId),
        kind: c.kind,
        title: c.title,
        start: c.startUtc === null || c.timeZone === null ? null : toZonedIso(c.startUtc, c.timeZone),
        end:
          c.endUtc === null || c.timeZone === null || POINT_KINDS.has(c.kind) ? null : toZonedIso(c.endUtc, c.timeZone),
        needsConfirmation: c.confirmationReasons.length > 0,
      })),
      uncertainties: r?.uncertainties ?? [],
      error:
        a.status === "FAILED"
          ? {
              code: a.errorCode ?? "INTERNAL_ERROR",
              message: ERROR_MESSAGES[a.errorCode ?? ""] ?? ERROR_MESSAGES.INTERNAL_ERROR!,
            }
          : null,
      createdAt: toIsoSeconds(a.createdAt),
      completedAt: a.completedAt === null ? null : toIsoSeconds(a.completedAt),
    };
  }
}
