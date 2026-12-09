import { IsString, IsUUID, Length } from "class-validator";

/** H-01·H-03·H-04 실행 요청 */
export class ExecuteCalendarDto {
  @IsString()
  @Length(1, 64)
  approvalId!: string;

  @IsUUID("4")
  operationId!: string;
}
