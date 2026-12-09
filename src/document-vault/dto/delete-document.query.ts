import { Type } from "class-transformer";
import { IsInt, Min } from "class-validator";

export class DeleteDocumentQuery {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  currentVersion!: number;
}
