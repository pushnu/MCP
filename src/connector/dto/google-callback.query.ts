import { IsOptional, IsString, Length } from "class-validator";

/** Google이 scope 등 다른 쿼리를 붙이므로 이 컨트롤러만 세 값을 골라 검증하고 나머지는 버린다. */
export class GoogleCallbackQuery {
  @IsOptional() @IsString() @Length(1, 2048) code?: string;
  @IsString() @Length(1, 200) state!: string;
  @IsOptional() @IsString() @Length(1, 200) error?: string;
}
