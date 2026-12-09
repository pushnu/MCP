import { ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString } from "class-validator";

export const ANALYSIS_PURPOSES = ["REQUIREMENTS", "EVENTS"] as const;
export type AnalysisPurpose = (typeof ANALYSIS_PURPOSES)[number];

export class CreatePreviewDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(ANALYSIS_PURPOSES, { each: true })
  purposes!: AnalysisPurpose[];

  /** null이면 서명·수신자 블록을 뺀 전체 */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  selectedBlockIds?: string[] | null;

  /** 기본 true */
  @IsOptional()
  @IsBoolean()
  redact?: boolean | null;
}
