import { ElectronAPI } from "@electron-toolkit/preload";

import type { GmailApi } from "../shared/gmail";
import type { GoogleApi } from "../shared/google";
import type { DocumentsApi } from "../shared/documents";
import type { CalendarApi } from "../shared/calendar";
import type { SystemApi } from "../shared/backend";

declare global {
  interface Window {
    electron: ElectronAPI;
    api: {
      gmail: GmailApi;
      google: GoogleApi;
      documents: DocumentsApi;
      calendar: CalendarApi;
      system: SystemApi;
    };
  }
}
