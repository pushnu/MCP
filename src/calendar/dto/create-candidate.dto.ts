import { IsBoolean, IsIn, IsOptional, IsString, IsTimeZone, Length } from "class-validator";
import type { CandidateKind } from "./find-candidates.query.js";

/** G-07 본문. 시간 검사는 G-05와 같은 toDbTime으로 한다. */
export class CreateCandidateDto {
  @IsString()
  @Length(1, 200)
  title!: string;

  @IsOptional()
  @IsIn(["DEADLINE", "EVENT", "REMINDER"])
  kind?: CandidateKind;

  @IsString()
  @Length(10, 40)
  start!: string;

  @IsOptional()
  @IsString()
  @Length(10, 40)
  end?: string | null;

  @IsBoolean()
  allDay!: boolean;

  @IsTimeZone()
  timeZone!: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  location?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 4000)
  description?: string | null;
}
