import { Module } from "@nestjs/common";
import { AnalysisModule } from "../analysis/analysis.module.js";
import { DocumentVaultModule } from "../document-vault/document-vault.module.js";
import { ProfileModule } from "../profile/profile.module.js";
import { DocxRenderer } from "./docx-renderer.js";
import { DraftController } from "./draft.controller.js";
import { DraftRepository } from "./draft.repository.js";
import { DraftService } from "./draft.service.js";
import { MissingCheckService } from "./missing-check.service.js";
import { PreparationController } from "./preparation.controller.js";
import { PreparationRepository } from "./preparation.repository.js";
import { PreparationService } from "./preparation.service.js";
import { DEFAULT_TEMPLATE_DIR, TEMPLATE_DIR, TemplateAssets } from "./template-assets.js";
import { TemplateController } from "./template.controller.js";
import { TemplateRepository } from "./template.repository.js";
import { TemplateService } from "./template.service.js";

@Module({
  imports: [AnalysisModule, ProfileModule, DocumentVaultModule],
  controllers: [TemplateController, PreparationController, DraftController],
  providers: [
    { provide: TEMPLATE_DIR, useValue: DEFAULT_TEMPLATE_DIR },
    TemplateAssets,
    TemplateRepository,
    TemplateService,
    MissingCheckService,
    PreparationRepository,
    PreparationService,
    DocxRenderer,
    DraftRepository,
    DraftService,
  ],
  exports: [TemplateService, TemplateAssets, PreparationService, MissingCheckService, DraftService],
})
export class DocumentModule {}
