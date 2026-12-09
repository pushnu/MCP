import { Type } from "class-transformer";
import { IsInt, Min } from "class-validator";

export class DeleteFieldQuery {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}
