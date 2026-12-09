import { IsIn, IsISO8601, IsOptional, IsString, Length, ValidateIf } from "class-validator";

export const CREATE_SOURCE_TYPES = ["MAIL_TEXT", "MAIL_FILE", "NOTICE_TEXT", "NOTICE_FILE"] as const;
export type CreateSourceType = (typeof CREATE_SOURCE_TYPES)[number];

/** JSON 요청이면 text, multipart 요청이면 file 칸으로 원문을 받는다. */
export class CreateSourceDto {
  @IsIn(CREATE_SOURCE_TYPES)
  sourceType!: CreateSourceType;

  @IsString()
  @Length(1, 300)
  title!: string;

  // sourceType이 빠졌거나 문자열이 아니어도 여기서 터지지 않게 확인한다.
  @ValidateIf((o: CreateSourceDto) => typeof o.sourceType === "string" && o.sourceType.endsWith("_TEXT"))
  @IsString()
  @Length(1, 100_000)
  text?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  sender?: string;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  receivedAt?: string;
}
