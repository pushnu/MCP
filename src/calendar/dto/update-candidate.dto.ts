import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsTimeZone, Length, Min } from "class-validator";
import type { CandidateKind } from "./find-candidates.query.js";

/**
 * G-05 본문. 보낸 필드만 바꾼다.
 * null: start·end·timeZone·location·description은 값을 지우고, title·kind·allDay·status는 바꾸지 않는다.
 */
export class UpdateCandidateDto {
  @IsInt()
  @Min(1)
  revision!: number;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string | null;

  @IsOptional()
  @IsIn(["DEADLINE", "EVENT", "REMINDER"])
  kind?: CandidateKind | null;

  @IsOptional()
  @IsString()
  @Length(10, 40)
  start?: string | null;

  @IsOptional()
  @IsString()
  @Length(10, 40)
  end?: string | null;

  @IsOptional()
  @IsBoolean()
  allDay?: boolean | null;

  @IsOptional()
  @IsTimeZone()
  timeZone?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  location?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 4000)
  description?: string | null;

  @IsOptional()
  @IsIn(["EXCLUDED", "PENDING_REVIEW"])
  status?: "EXCLUDED" | "PENDING_REVIEW" | null;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  excludeReason?: string | null;
}
