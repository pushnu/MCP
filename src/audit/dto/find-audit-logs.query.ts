import { Type } from "class-transformer";
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Length, Max, Min } from "class-validator";
import { AUDIT_ACTIONS, type AuditAction } from "../audit.types.js";

export class FindAuditLogsQuery {
  @IsOptional()
  @IsIn(AUDIT_ACTIONS)
  action?: AuditAction;

  @IsOptional()
  @IsIn(["SUCCEEDED", "FAILED", "BLOCKED"])
  result?: "SUCCEEDED" | "FAILED" | "BLOCKED";

  @IsOptional()
  @IsString()
  @Length(1, 64)
  approvalId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  targetId?: string;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  cursor?: string;
}
