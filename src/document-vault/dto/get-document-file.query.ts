import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, Min } from "class-validator";

export const FILE_PURPOSES = ["PREVIEW", "EXPORT"] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

/** B-09 쿼리. version이 없으면 현재 버전이다. */
export class GetDocumentFileQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @IsOptional()
  @IsIn(FILE_PURPOSES)
  purpose: FilePurpose = "PREVIEW";
}
