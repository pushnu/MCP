export type GoogleService = "gmail" | "calendar";

export interface GoogleConnection {
  status: "disconnected" | "connected" | "expired" | "error";
  lastCheckedAt: string | null;
  account?: string;
}

export interface GoogleStatus {
  gmail: GoogleConnection;
  calendar: GoogleConnection;
  timeZone: string;
}

export type GoogleConnectResult =
  { status: "ok" | "cancelled" } | { status: "error"; message: string };

export interface GoogleApi {
  status: () => Promise<GoogleStatus>;
  connect: (service: GoogleService) => Promise<GoogleConnectResult>;
  disconnect: (service: GoogleService) => Promise<boolean>;
}
