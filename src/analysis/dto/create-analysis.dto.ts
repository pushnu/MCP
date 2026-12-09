import { IsBoolean, IsOptional, IsString, IsTimeZone, Length } from "class-validator";

export class CreateAnalysisDto {
  @IsString()
  @Length(1, 64)
  sourceId!: string;

  @IsString()
  @Length(1, 64)
  previewId!: string;

  @IsString()
  @Length(1, 128)
  payloadHash!: string;

  /** true만 허용한다. false면 403 */
  @IsBoolean()
  confirmTransfer!: boolean;

  /** 기본 Asia/Seoul */
  @IsOptional()
  @IsTimeZone()
  timeZone?: string;
}
