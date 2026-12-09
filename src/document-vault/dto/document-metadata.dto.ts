import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, Length } from "class-validator";
import { IsDateOnly } from "../../common/validators.js";

export const DOC_TYPES = ["ID_CARD", "RESUME", "CERTIFICATE", "TRANSCRIPT", "ASSIGNMENT", "PHOTO", "ETC"] as const;
export type DocType = (typeof DOC_TYPES)[number];

export class DocumentMetadataDto {
  @IsString()
  @Length(1, 100)
  title!: string;

  @IsIn(DOC_TYPES)
  docType!: DocType;

  @IsOptional()
  @IsDateOnly()
  issuedAt?: string | null;

  @IsOptional()
  @IsDateOnly()
  expiresAt?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @Length(1, 30, { each: true })
  tags?: string[] | null;
}
