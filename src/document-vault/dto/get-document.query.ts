import { IsBoolean, IsOptional } from "class-validator";
import { QueryBoolean } from "../../common/query.js";

export class GetDocumentQuery {
  @IsOptional()
  @QueryBoolean()
  @IsBoolean()
  verify: boolean = false;
}
