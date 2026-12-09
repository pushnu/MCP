import { Type } from "class-transformer";
import { IsBoolean, IsInt, IsOptional, IsString, Length, Max, Min } from "class-validator";
import { QueryBoolean } from "../../common/query.js";
import { IsDateOnly } from "../../common/validators.js";

export class SearchMailQuery {
  @IsOptional() @IsString() @Length(1, 200) keywords?: string;
  @IsOptional() @IsString() @Length(1, 200) from?: string;
  @IsOptional() @IsDateOnly() after?: string;
  @IsOptional() @IsDateOnly() before?: string;
  @IsOptional() @QueryBoolean() @IsBoolean() scheduleOnly: boolean = true;
  @IsOptional() @QueryBoolean() @IsBoolean() hasAttachment?: boolean;
  @IsOptional() @IsString() @Length(1, 500) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit: number = 20;
  @IsOptional() @IsString() @Length(1, 500) cursor?: string;
}
