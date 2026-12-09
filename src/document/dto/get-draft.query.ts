import { IsBoolean, IsOptional } from "class-validator";
import { QueryBoolean } from "../../common/query.js";

export class GetDraftQuery {
  @IsOptional() @QueryBoolean() @IsBoolean() reveal: boolean = false;
}
