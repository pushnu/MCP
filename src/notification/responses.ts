import type { NotificationPayload, NotificationType } from "./notification.types.js";

export interface NotificationItemResponse {
  notificationId: string;
  type: NotificationType;
  title: string;
  message: string | null;
  target: NotificationPayload["target"];
  dueAt: string | null;
  status: "UNREAD" | "READ";
  createdAt: string;
}

export interface NotificationListResponse {
  items: NotificationItemResponse[];
  unreadCount: number;
  nextCursor: string | null;
}

export interface UpdateNotificationResponse {
  notificationId: string;
  status: "UNREAD" | "READ";
  readAt: string | null;
  unreadCount: number;
}
