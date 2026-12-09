import { IsBoolean, IsOptional, IsString, Length, Matches } from "class-validator";

export class ExportDraftDto {
  /** 경로 문자·줄바꿈이 없는 .docx 이름. 헤더에 줄바꿈이 들어갈 수 없게 여기서 막는다. */
  @IsOptional() @IsString() @Length(1, 120) @Matches(/^[^\\/:*?"<>|\r\n]+\.docx$/i) fileName?: string;
  @IsBoolean() confirmPlaintextExport!: boolean;
}
