import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { SourceService } from "../source/source.service.js";
import { AnalysisRepository } from "./analysis.repository.js";
import { AnalysisRunner } from "./analysis.runner.js";
import type { CreateAnalysisDto } from "./dto/create-analysis.dto.js";
import type { CreateAnalysisResponse } from "./responses.js";

export const DEFAULT_TIME_ZONE = "Asia/Seoul";

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

@Injectable()
export class AnalysisService {
  constructor(
    @Inject(AnalysisRepository) private readonly repo: AnalysisRepository,
    @Inject(AnalysisRunner) private readonly runner: AnalysisRunner,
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
}
