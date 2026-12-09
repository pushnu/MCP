import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  callBackend,
  downloadFromBackend,
  startBackend,
  unavailable,
  uploadToBackend,
  type ApiResult,
  type FileResult,
  type RunningBackend,
} from "./backend";
import { buildDocumentForm, DOCUMENT_EXTENSIONS, MAX_FILES } from "./documents";
import { safeFileName } from "./file-names";
import { isGoogleAuthUrl, parseApiRequest, RequestRejected } from "./request-guard";

const startedAt = new Date().toISOString();
const devServerUrl = process.env.ROBY_DEV_SERVER_URL;
let backend: RunningBackend | null = null;

/**
 * 개발 중에는 저장소 루트에서 `npm run build`로 만든 백엔드(dist/main.js)를 시스템 Node로 띄운다.
 * better-sqlite3가 Electron의 Node와 ABI가 달라 ELECTRON_RUN_AS_NODE로는 띄우지 않는다.
 * 경로는 비밀이 아니므로 환경 변수로 바꿀 수 있다.
 */
function backendOptions() {
  const repoRoot = resolve(app.getAppPath(), "..");
  return {
    nodePath: process.env.ROBY_NODE_PATH ?? "node",
    entry: process.env.ROBY_BACKEND_ENTRY ?? join(repoRoot, "dist", "main.js"),
    cwd: repoRoot,
  };
}

/** 우리 화면에서 온 IPC만 받는다. */
function fromOurPage(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? "";
  if (devServerUrl !== undefined) return url.startsWith(devServerUrl);
  return url.startsWith("file://");
}

function rejected(message: string): ApiResult {
  return { ok: false, status: 400, body: { error: { code: "REQUEST_REJECTED", message } } };
}

/** B-09 요청. ID 형식이 아니면 null */
function fileRequest(documentId: unknown, purpose: "PREVIEW" | "EXPORT", version?: unknown) {
  if (typeof documentId !== "string") return null;
  const query: Record<string, string | number> = { purpose };
  if (typeof version === "number" && Number.isInteger(version) && version > 0) query.version = version;
  try {
    return parseApiRequest({ method: "GET", path: `/vault/documents/${documentId}/file`, query });
  } catch {
    return null;
  }
}

function registerIpc(): void {
  ipcMain.handle("roby:request", async (event, raw: unknown): Promise<ApiResult> => {
    if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
    let req;
    try {
      req = parseApiRequest(raw);
    } catch (e) {
      return rejected(e instanceof RequestRejected ? e.message : "요청 형식이 아닙니다.");
    }
    if (backend === null) return unavailable();
    try {
      return await callBackend(backend, req);
    } catch {
      return unavailable();
    }
  });

  ipcMain.handle("roby:add-documents", async (event): Promise<ApiResult | { canceled: true }> => {
    if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "내 자료에 추가할 파일",
      properties: ["openFile", "multiSelections"] as ("openFile" | "multiSelections")[],
      filters: [{ name: "문서·이미지", extensions: DOCUMENT_EXTENSIONS }],
    };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
    if (picked.filePaths.length > MAX_FILES) return rejected(`파일은 한 번에 ${MAX_FILES}개까지 추가할 수 있습니다.`);
    if (backend === null) return unavailable();
    try {
      const files = await Promise.all(picked.filePaths.map(async (path) => ({ path, content: await readFile(path) })));
      return await uploadToBackend(backend, "/vault/documents", buildDocumentForm(files));
    } catch (e) {
      return rejected(e instanceof Error ? e.message : "파일을 읽지 못했습니다.");
    }
  });

  ipcMain.handle("roby:open-google-auth", async (event, url: unknown): Promise<boolean> => {
    if (!fromOurPage(event) || !isGoogleAuthUrl(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  // B-09 미리보기: 파일 바이트를 화면 메모리로만 넘긴다. 디스크에 쓰지 않는다.
  ipcMain.handle("roby:document-file", async (event, documentId: unknown, version?: unknown): Promise<FileResult> => {
    if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
    const req = fileRequest(documentId, "PREVIEW", version);
    if (req === null) return rejected("문서 ID 형식이 아닙니다.");
    if (backend === null) return unavailable();
    try {
      return await downloadFromBackend(backend, req);
    } catch {
      return unavailable();
    }
  });

  // B-09 내보내기: 저장 위치를 먼저 고르게 하고, 고른 뒤에만 EXPORT로 받아 쓴다(취소하면 기록도 남지 않는다).
  ipcMain.handle(
    "roby:export-document",
    async (event, documentId: unknown, suggestedName: unknown): Promise<ApiResult | { canceled: true }> => {
      if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
      const req = fileRequest(documentId, "EXPORT");
      if (req === null) return rejected("문서 ID 형식이 아닙니다.");
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = { title: "내보낼 위치", defaultPath: safeFileName(suggestedName) };
      const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (picked.canceled || picked.filePath === undefined || picked.filePath === "") return { canceled: true };
      if (backend === null) return unavailable();
      try {
        const file = await downloadFromBackend(backend, req);
        if (!("bytes" in file)) return file;
        await writeFile(picked.filePath, file.bytes);
        return { ok: true, status: 200, body: { fileName: basename(picked.filePath) } };
      } catch {
        return rejected("파일을 저장하지 못했습니다.");
      }
    },
  );

  ipcMain.handle("roby:app-info", (event) => {
    if (!fromOurPage(event)) return null;
    return { startedAt, backendReady: backend !== null };
  });
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    title: "RObY",
    backgroundColor: "#f4f5f7",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  // 화면 안에서 다른 주소로 이동하거나 새 창을 여는 것을 막는다. 외부 링크는 Main이 검사해 연다.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (devServerUrl !== undefined) void win.loadURL(devServerUrl);
  else void win.loadFile(join(__dirname, "..", "dist-renderer", "index.html"));
}

app.whenReady().then(async () => {
  registerIpc();
  try {
    backend = await startBackend(backendOptions());
  } catch (e) {
    // 화면은 띄우고, 요청마다 BACKEND_UNAVAILABLE을 돌려준다.
    console.error(e instanceof Error ? e.message : "백엔드를 시작하지 못했습니다.");
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("will-quit", () => {
  // 표준 입력을 닫으면 백엔드도 스스로 종료한다(src/main.ts).
  backend?.stop();
});
