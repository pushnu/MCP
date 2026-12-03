/** A-01 명세의 Response 표를 그대로 옮긴 타입 */
export interface StatusResponse {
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
    google: GoogleConnectorStatus;
  };
  ai: {
    configured: boolean;
  };
  serverTime: string;
}

export type GoogleConnectorStatus = "NOT_CONNECTED" | "CONNECTING" | "CONNECTED" | "EXPIRED" | "ERROR";
