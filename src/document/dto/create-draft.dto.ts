import { IsString, IsUUID, Length } from "class-validator";

export class CreateDraftDto {
  @IsString() @Length(1, 64) approvalId!: string;
  @IsUUID("4") operationId!: string;
}
