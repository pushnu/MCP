import { ArrayMinSize, ArrayUnique, IsArray, IsIn } from "class-validator";

export class ConnectGoogleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(["GMAIL_READ", "CALENDAR_READ"], { each: true })
  features!: ("GMAIL_READ" | "CALENDAR_READ")[];
}
