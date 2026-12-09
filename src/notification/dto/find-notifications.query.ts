import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from "class-validator";
import { NOTIFICATION_TYPES, type NotificationType } from "../notification.types.js";

export class FindNotificationsQuery {
  @IsOptional()
  @IsIn(["UNREAD", "READ"])
  status?: "UNREAD" | "READ";

  @IsOptional()
  @IsIn(NOTIFICATION_TYPES)
  type?: NotificationType;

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
