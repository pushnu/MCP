import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Length, Min } from "class-validator";
import { IsDateOnly } from "../../common/validators.js";

/** B-07 multipart 본문의 글자 칸. 파일은 "file" 칸으로 따로 받는다. */
export class AddVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  currentVersion!: number;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  note?: string;

  @IsOptional()
  @IsDateOnly()
  issuedAt?: string;

  @IsOptional()
  @IsDateOnly()
  expiresAt?: string;
}
