import { IsOptional, IsString, Length } from "class-validator";

export class FindTemplatesQuery {
  /** 양식 이름 검색어. 글자 그대로 포함 여부만 본다. */
  @IsOptional()
  @IsString()
  @Length(1, 100)
  keyword?: string;
}
