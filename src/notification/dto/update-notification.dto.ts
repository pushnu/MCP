import { IsIn } from "class-validator";

export class UpdateNotificationDto {
  @IsIn(["READ", "UNREAD"])
  status!: "READ" | "UNREAD";
}
