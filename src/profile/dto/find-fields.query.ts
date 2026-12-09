import { Transform } from "class-transformer";
import { IsArray, IsBoolean, IsIn, IsOptional } from "class-validator";
import { QueryBoolean } from "../../common/query.js";

export const PROFILE_KEYS = [
  "NAME",
  "PHONE",
  "EMAIL",
  "BIRTH_DATE",
  "ADDRESS",
  "SCHOOL",
  "STUDENT_ID",
  "MAJOR",
  "BANK_ACCOUNT",
  "CUSTOM",
] as const;
export const PROFILE_CATEGORIES = ["BASIC", "CONTACT", "EDUCATION", "CAREER", "FINANCE", "ETC"] as const;

export type ProfileKey = (typeof PROFILE_KEYS)[number];
export type ProfileCategory = (typeof PROFILE_CATEGORIES)[number];

export class FindFieldsQuery {
  @IsOptional()
  @IsIn(PROFILE_CATEGORIES)
  category?: ProfileCategory;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.split(",") : value))
  @IsArray()
  @IsIn(PROFILE_KEYS, { each: true })
  keys?: ProfileKey[];

  @IsOptional()
  @QueryBoolean()
  @IsBoolean()
  reveal: boolean = false;
}
