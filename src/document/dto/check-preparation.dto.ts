import { Type } from "class-transformer";
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from "class-validator";

export const PREPARATION_PROFILE_CATEGORIES = ["BASIC", "CONTACT", "EDUCATION", "CAREER", "FINANCE", "ETC"] as const;
export const PREPARATION_DOCUMENT_TYPES = [
  "ID_CARD",
  "RESUME",
  "CERTIFICATE",
  "TRANSCRIPT",
  "ASSIGNMENT",
  "PHOTO",
  "ETC",
] as const;

export class PreparationScopeDto {
  @IsArray()
  @ArrayUnique()
  @IsIn(PREPARATION_PROFILE_CATEGORIES, { each: true })
  profileCategories!: string[];

  @IsArray()
  @ArrayUnique()
  @IsIn(PREPARATION_DOCUMENT_TYPES, { each: true })
  documentTypes!: string[];
}

export class CheckPreparationDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  templateId?: string | null;

  @IsDefined()
  @ValidateNested()
  @Type(() => PreparationScopeDto)
  scope!: PreparationScopeDto;

  @IsOptional()
  @IsBoolean()
  notify?: boolean;
}
