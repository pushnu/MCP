import { Body, Controller, Delete, Get, Inject, Param, Put, Query } from "@nestjs/common";
import { DeleteFieldQuery } from "./dto/delete-field.query.js";
import { FindFieldsQuery } from "./dto/find-fields.query.js";
import { ProfileBody } from "./dto/profile.body.js";
import { ProfileQuery } from "./dto/profile.query.js";
import { SaveFieldsDto } from "./dto/save-fields.dto.js";
import { ProfileService } from "./profile.service.js";
import type { DeleteFieldResponse, FieldListResponse, SaveFieldsResponse } from "./responses.js";

@Controller()
export class ProfileController {
  constructor(@Inject(ProfileService) private readonly profile: ProfileService) {}

  /** B-01 개인정보 항목 조회 */
  @Get("profile/fields")
  find(@Query() q: FindFieldsQuery): FieldListResponse {
    return this.profile.find(q);
  }

  /** B-02 개인정보 항목 일괄 저장 */
  @Put("profile/fields")
  save(@Body() dto: SaveFieldsDto, @Query() _query: ProfileQuery): SaveFieldsResponse {
    return this.profile.save(dto.items);
  }

  /** B-03 개인정보 항목 삭제 */
  @Delete("profile/fields/:fieldId")
  remove(
    @Param("fieldId") fieldId: string,
    @Query() q: DeleteFieldQuery,
    @Body() _body: ProfileBody,
  ): DeleteFieldResponse {
    return this.profile.remove(fieldId, q.revision);
  }
}
