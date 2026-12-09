import { ArrayMaxSize, ArrayUnique, IsArray, IsOptional, IsString } from "class-validator";

export class ImportMailDto {
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ArrayUnique() @IsString({ each: true }) attachmentIds?: string[];
}
