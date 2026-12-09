import { Controller, Get, Inject, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { FindTemplatesQuery } from "./dto/find-templates.query.js";
import type { TemplateListResponse } from "./responses.js";
import { TemplateService } from "./template.service.js";

@Controller()
export class TemplateController {
  constructor(@Inject(TemplateService) private readonly templates: TemplateService) {}

  /** D-01 서류 양식 목록 조회. 양식에는 개인정보가 없어 잠금 중에도 된다. */
  @Get("templates")
  @AllowLocked()
  find(@Query() q: FindTemplatesQuery): TemplateListResponse {
    return this.templates.find(q.keyword);
  }
}
