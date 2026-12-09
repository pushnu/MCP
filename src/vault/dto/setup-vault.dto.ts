import { IsString, Length } from "class-validator";

export class SetupVaultDto {
  @IsString()
  @Length(8, 128)
  password!: string;

  @IsString()
  @Length(8, 128)
  passwordConfirm!: string;
}
