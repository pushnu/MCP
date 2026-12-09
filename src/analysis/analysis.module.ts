import { Module } from "@nestjs/common";
import { ProfileModule } from "../profile/profile.module.js";
import { SourceModule } from "../source/source.module.js";
import { VaultModule } from "../vault/vault.module.js";
import { AnalysisController } from "./analysis.controller.js";
import { AnalysisRepository } from "./analysis.repository.js";
import { AnalysisRunner } from "./analysis.runner.js";
import { AnalysisService } from "./analysis.service.js";
import { CandidateIngestService } from "./candidate-ingest.service.js";
import { CandidateRepository } from "./candidate.repository.js";
import { AnalysisPreviewController } from "./analysis-preview.controller.js";
import { AnalysisPreviewRepository } from "./analysis-preview.repository.js";
import { AnalysisPreviewService } from "./analysis-preview.service.js";
import { Redactor } from "./redactor.js";

/**
 * AnalysisProvider는 여기서 등록하지 않는다. 제공자·모델이 정해지면(03 보완점 N-03) 그 모듈이 전역으로 내보낸다.
 * 등록되지 않으면 미리보기·분석은 409 AI_PROVIDER_NOT_CONFIGURED다.
 */
@Module({
  imports: [SourceModule, ProfileModule, VaultModule],
  controllers: [AnalysisPreviewController, AnalysisController],
  providers: [
    AnalysisPreviewService,
    AnalysisPreviewRepository,
    Redactor,
    AnalysisService,
    AnalysisRepository,
    AnalysisRunner,
    CandidateIngestService,
    CandidateRepository,
  ],
  exports: [CandidateIngestService, AnalysisService],
})
export class AnalysisModule {}
