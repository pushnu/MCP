import { IsIn, IsOptional, IsString, Length } from "class-validator";

export class DecideApprovalDto {
  @IsIn(["APPROVE", "REJECT"])
  decision!: "APPROVE" | "REJECT";

  @IsString()
  @Length(1, 128)
  scopeHash!: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  reason?: string | null;
}
