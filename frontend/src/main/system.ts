import type { BrowserWindow } from "electron";
import type { BackendStatus, BackendStatusResult } from "../shared/backend";
import { backendRequest } from "./localBackend";

export function registerSystem(window: BrowserWindow, rendererUrl: string): void {
  window.webContents.ipc.handle("system:status", async (event): Promise<BackendStatusResult> => {
    if (
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame?.url !== rendererUrl
    ) {
      return { status: "error", code: "CALLER_NOT_ALLOWED" };
    }
    try {
      const data = await backendRequest<BackendStatus>("/api/system/status");
      if (
        typeof data.appVersion !== "string" ||
        !data.backend ||
        !data.db ||
        !data.vault ||
        !data.connectors ||
        !data.ai
      ) {
        return { status: "error", code: "INVALID_RESPONSE" };
      }
      return { status: "ok", data };
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return { status: "error", code: /^[A-Z_]{4,60}$/.test(code) ? code : "BACKEND_UNAVAILABLE" };
    }
  });
}
