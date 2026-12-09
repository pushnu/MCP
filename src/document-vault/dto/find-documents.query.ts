import { Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from "class-validator";
import { QueryBoolean } from "../../common/query.js";
import { IsDateOnly } from "../../common/validators.js";
import { DOC_TYPES, type DocType } from "./document-metadata.dto.js";

export class FindDocumentsQuery {
  @IsOptional()
  @IsIn(DOC_TYPES)
  docType?: DocType;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  keyword?: string;

  @IsOptional()
  @IsDateOnly()
  expiringBefore?: string;

  /** true면 휴지통에 있는 문서만(B-10) */
  @IsOptional()
  @QueryBoolean()
  @IsBoolean()
  inTrash: boolean = false;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  cursor?: string;
}
