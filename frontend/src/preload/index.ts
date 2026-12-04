import { contextBridge, ipcRenderer } from "electron";
import { electronAPI } from "@electron-toolkit/preload";
import type { GmailApi } from "../shared/gmail";
import type { GoogleApi } from "../shared/google";
import type { DocumentsApi } from "../shared/documents";
import type { CalendarApi } from "../shared/calendar";
import type { SystemApi } from "../shared/backend";

// Custom APIs for renderer
const api: {
  gmail: GmailApi;
  google: GoogleApi;
  documents: DocumentsApi;
  calendar: CalendarApi;
  system: SystemApi;
} = {
  gmail: {
    load: (input = {}) => ipcRenderer.invoke("gmail:load", input),
    attachments: (messageId) => ipcRenderer.invoke("gmail:attachments", messageId),
    saveAttachment: (messageId, partId) =>
      ipcRenderer.invoke("gmail:save-attachment", messageId, partId)
  },
  google: {
    status: () => ipcRenderer.invoke("google:status"),
    connect: (service) => ipcRenderer.invoke("google:connect", service),
    disconnect: (service) => ipcRenderer.invoke("google:disconnect", service)
  },
  documents: {
    list: (location) => ipcRenderer.invoke("documents:list", location),
    add: () => ipcRenderer.invoke("documents:add"),
    preview: (id) => ipcRenderer.invoke("documents:preview", id),
    export: (id) => ipcRenderer.invoke("documents:export", id),
    change: (id, action) => ipcRenderer.invoke("documents:change", id, action)
  },
  system: { status: () => ipcRenderer.invoke("system:status") },
  calendar: {
    list: (range) => ipcRenderer.invoke("calendar:list", range),
    importGoogle: (range) => ipcRenderer.invoke("calendar:import-google", range),
    createCandidate: (input) => ipcRenderer.invoke("calendar:create-candidate", input)
  }
};

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld("api", api);
    contextBridge.exposeInMainWorld("electron", electronAPI);
  } catch (error) {
    console.error(error);
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI;
  // @ts-ignore (define in dts)
  window.api = api;
}
