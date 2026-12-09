import { IsInt, IsOptional, IsString, Length, Max, Min } from "class-validator";

export class UnlockVaultDto {
  @IsString()
  @Length(1, 128)
  password!: string;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(240)
  autoLockMinutes?: number | null;
}
