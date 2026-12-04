export interface BackendStatus {
  appVersion: string;
  backend: {
    status: "STARTING" | "READY" | "ERROR";
    message: string | null;
  };
  db: {
    status: "READY" | "MIGRATING" | "ERROR";
    schemaVersion: number;
    encrypted: boolean;
  };
  vault: {
    initialized: boolean;
    status: "UNINITIALIZED" | "LOCKED" | "UNLOCKED";
    autoLockAt: string | null;
  };
  connectors: {
    google: "NOT_CONNECTED" | "CONNECTING" | "CONNECTED" | "EXPIRED" | "ERROR";
  };
  ai: { configured: boolean };
  serverTime: string;
}

export type BackendStatusResult =
  { status: "ok"; data: BackendStatus } | { status: "error"; code: string };

export interface SystemApi {
  status(): Promise<BackendStatusResult>;
}
