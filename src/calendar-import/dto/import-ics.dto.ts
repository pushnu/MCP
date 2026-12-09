import { IsOptional, IsString, IsTimeZone, Length, ValidateIf } from "class-validator";
import { IsDateOnly } from "../../common/validators.js";

export class ImportIcsDto {
  @IsOptional() @IsString() @Length(1, 2000) url?: string | null;
  @IsOptional() @IsString() @Length(1, 64) sourceId?: string | null;
  @ValidateIf((o: ImportIcsDto) => typeof o.sourceId === "string") @IsString() @Length(1, 64) attachmentId?:
    string | null;
  @IsOptional() @IsDateOnly() rangeStart?: string | null;
  @IsOptional() @IsDateOnly() rangeEnd?: string | null;
  @IsOptional() @IsTimeZone() defaultTimeZone?: string | null;
}
