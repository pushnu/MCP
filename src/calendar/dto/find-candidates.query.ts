import { Transform, Type } from "class-transformer";
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from "class-validator";
import { QueryBoolean } from "../../common/query.js";

export const CANDIDATE_STATUS = ["PENDING_REVIEW", "EXCLUDED", "REGISTERED"] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUS)[number];
export type CandidateKind = "DEADLINE" | "EVENT" | "REMINDER";

export class FindCandidatesQuery {
  /** 쉼표로 여러 개. 기본 PENDING_REVIEW */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.split(",") : value))
  @IsArray()
  @ArrayUnique()
  @IsIn(CANDIDATE_STATUS, { each: true })
  status: CandidateStatus[] = ["PENDING_REVIEW"];

  @IsOptional()
  @IsString()
  @Length(1, 64)
  analysisId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  sourceId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  importId?: string;

  @IsOptional()
  @IsIn(["DEADLINE", "EVENT", "REMINDER"])
  kind?: CandidateKind;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  to?: string;

  @IsOptional()
  @QueryBoolean()
  @IsBoolean()
  needsConfirmation?: boolean;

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
