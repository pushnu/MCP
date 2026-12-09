import { contextBridge, ipcRenderer } from "electron";

// 화면에는 이 다섯 가지만 연다. 화면은 세션 토큰·포트·파일 경로를 직접 다루지 않는다.
contextBridge.exposeInMainWorld("roby", {
  request: (req: unknown) => ipcRenderer.invoke("roby:request", req),
  addDocuments: () => ipcRenderer.invoke("roby:add-documents"),
  openGoogleAuth: (url: string) => ipcRenderer.invoke("roby:open-google-auth", url),
  trash: {
    list: () => ipcRenderer.invoke("roby:trash", "list"),
    add: (documentId: string) => ipcRenderer.invoke("roby:trash", "add", documentId),
    remove: (documentId: string) => ipcRenderer.invoke("roby:trash", "remove", documentId),
  },
  appInfo: () => ipcRenderer.invoke("roby:app-info"),
});
