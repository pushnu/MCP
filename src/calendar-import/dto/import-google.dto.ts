import { IsISO8601, IsOptional, IsString, Length } from "class-validator";

export class ImportGoogleDto {
  @IsOptional() @IsString() @Length(1, 200) calendarId?: string | null;
  @IsISO8601({ strict: true, strictSeparator: true }) timeMin!: string;
  @IsISO8601({ strict: true, strictSeparator: true }) timeMax!: string;
  @IsOptional() @IsString() @Length(1, 200) keyword?: string | null;
}
