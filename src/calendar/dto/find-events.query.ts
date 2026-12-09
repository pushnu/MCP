import { Type } from "class-transformer";
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Length, Matches, Max, Min } from "class-validator";
import type { CandidateKind } from "./find-candidates.query.js";

/** 오프셋(Z 또는 ±hh:mm)으로 끝나는 시각. 쿼리의 +가 공백으로 바뀌면 여기서 걸린다. */
const WITH_OFFSET = /(Z|[+-]\d{2}:\d{2})$/;

export class FindEventsQuery {
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: "start에는 시간대 오프셋이 있어야 합니다." })
  start!: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: "end에는 시간대 오프셋이 있어야 합니다." })
  end!: string;

  @IsOptional()
  @IsIn(["DEADLINE", "EVENT", "REMINDER"])
  kind?: CandidateKind;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  keyword?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 100;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  cursor?: string;
}
