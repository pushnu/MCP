import { Controller, Get, Inject, Query } from "@nestjs/common";
import { FindFieldsQuery } from "./dto/find-fields.query.js";
import { ProfileService } from "./profile.service.js";
import type { FieldListResponse } from "./responses.js";

@Controller()
export class ProfileController {
  constructor(@Inject(ProfileService) private readonly profile: ProfileService) {}

  /** B-01 개인정보 항목 조회 */
  @Get("profile/fields")
  find(@Query() q: FindFieldsQuery): FieldListResponse {
    return this.profile.find(q);
  }
}
