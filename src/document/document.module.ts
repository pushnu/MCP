import { Module } from "@nestjs/common";
import { DEFAULT_TEMPLATE_DIR, TEMPLATE_DIR, TemplateAssets } from "./template-assets.js";
import { TemplateController } from "./template.controller.js";
import { TemplateRepository } from "./template.repository.js";
import { TemplateService } from "./template.service.js";

@Module({
  controllers: [TemplateController],
  providers: [
    { provide: TEMPLATE_DIR, useValue: DEFAULT_TEMPLATE_DIR },
    TemplateAssets,
    TemplateRepository,
    TemplateService,
  ],
  exports: [TemplateService, TemplateAssets],
})
export class DocumentModule {}
