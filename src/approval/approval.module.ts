import { Global, Module } from "@nestjs/common";
import { AnalysisModule } from "../analysis/analysis.module.js";
import { CalendarModule } from "../calendar/calendar.module.js";
import { DocumentModule } from "../document/document.module.js";
import { DocumentVaultModule } from "../document-vault/document-vault.module.js";
import { ProfileModule } from "../profile/profile.module.js";
import { ApprovalController } from "./approval.controller.js";
import { ApprovalInvalidator } from "./approval-invalidator.js";
import { ApprovalRepository } from "./approval.repository.js";
import { ApprovalService } from "./approval.service.js";
import { ScopeBuilder } from "./scope-builder.js";

/**
 * 승인(E-01~E-03). ApprovalInvalidator는 자료를 바꾸는 모든 모듈이 쓰므로 전역으로 내보낸다.
 * 범위를 만들 때 각 모듈의 Service로 저장된 자료를 읽는다.
 */
@Global()
@Module({
  imports: [AnalysisModule, CalendarModule, DocumentModule, DocumentVaultModule, ProfileModule],
  controllers: [ApprovalController],
  providers: [ApprovalInvalidator, ApprovalRepository, ApprovalService, ScopeBuilder],
  exports: [ApprovalInvalidator],
})
export class ApprovalModule {}
