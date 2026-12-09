import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { IsDateOnly } from "../../common/validators.js";
import { PROFILE_CATEGORIES, PROFILE_KEYS, type ProfileCategory, type ProfileKey } from "./find-fields.query.js";

export class SaveFieldItem {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  fieldId?: string | null;

  @IsIn(PROFILE_KEYS)
  key!: ProfileKey;

  @ValidateIf((o: SaveFieldItem) => o.key === "CUSTOM" || (o.label !== undefined && o.label !== null))
  @IsString()
  @Length(1, 50)
  label?: string | null;

  @IsIn(PROFILE_CATEGORIES)
  category!: ProfileCategory;

  @IsString()
  @Length(1, 1000)
  value!: string;

  @IsOptional()
  @IsDateOnly()
  validUntil?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  sourceDocumentId?: string | null;

  @ValidateIf((o: SaveFieldItem) => typeof o.fieldId === "string")
  @IsInt()
  @Min(1)
  revision?: number | null;
}

export class SaveFieldsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SaveFieldItem)
  items!: SaveFieldItem[];
}
