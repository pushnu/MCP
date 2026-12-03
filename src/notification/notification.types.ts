export const NOTIFICATION_TYPES = [
  "MISSING_INFO",
  "MISSING_ATTACHMENT",
  "DEADLINE_SOON",
  "DOCUMENT_EXPIRING",
  "CALENDAR_CONFLICT",
  "SOURCE_CHANGED",
  "CONNECTOR_EXPIRED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type NotificationTargetType =
  "PROFILE" | "DOCUMENT_UPLOAD" | "DOCUMENT" | "ANALYSIS" | "CANDIDATE" | "EVENT" | "CONNECTOR";

/** 암호화해 payload_ciphertext에 넣는 내용 (I-01 명세의 title·message·target·dueAt) */
export interface NotificationPayload {
  title: string;
  message: string | null;
  target: { type: NotificationTargetType; id: string | null; analysisId: string | null } | null;
  dueAt: string | null;
}

export interface NewNotification {
  type: NotificationType;
  /** 같은 조건의 알림을 한 번만 만들기 위한 키. 예: "MISSING_ATTACHMENT|ANL_…|ASSIGNMENT" */
  dedupeKey: string;
  payload: NotificationPayload;
}
