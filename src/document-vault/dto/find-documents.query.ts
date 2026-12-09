import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from "class-validator";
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
