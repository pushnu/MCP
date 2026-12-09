import { contextBridge, ipcRenderer } from "electron";

// 화면에는 이 여섯 가지만 연다. 화면은 세션 토큰·포트·파일 경로를 직접 다루지 않는다.
contextBridge.exposeInMainWorld("roby", {
  request: (req: unknown) => ipcRenderer.invoke("roby:request", req),
  addDocuments: () => ipcRenderer.invoke("roby:add-documents"),
  addDocumentVersion: (documentId: string, currentVersion: number) =>
    ipcRenderer.invoke("roby:add-document-version", documentId, currentVersion),
  addSourceFile: (kind: "MAIL" | "NOTICE") => ipcRenderer.invoke("roby:add-source-file", kind),
  importIcsFile: (timeZone: string) => ipcRenderer.invoke("roby:import-ics-file", timeZone),
  documentFile: (documentId: string, version?: number) => ipcRenderer.invoke("roby:document-file", documentId, version),
  exportDocument: (documentId: string, fileName: string) =>
    ipcRenderer.invoke("roby:export-document", documentId, fileName),
  exportDraft: (draftId: string, fileName: string) => ipcRenderer.invoke("roby:export-draft", draftId, fileName),
  openGoogleAuth: (url: string) => ipcRenderer.invoke("roby:open-google-auth", url),
  appInfo: () => ipcRenderer.invoke("roby:app-info"),
});
