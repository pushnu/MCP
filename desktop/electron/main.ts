import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { basename, join } from "node:path";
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
import {
  buildDocumentForm,
  buildSingleFileForm,
  DOCUMENT_EXTENSIONS,
  MAX_FILES,
  sourceTitleOf,
  type PickedFile,
} from "./documents";
import { safeFileName } from "./file-names";
import { backendLaunch, readBundledGoogleClient } from "./launch";
import { isGoogleAuthUrl, parseApiRequest, RequestRejected } from "./request-guard";

const startedAt = new Date().toISOString();
const devServerUrl = process.env.ROBY_DEV_SERVER_URL;
let backend: RunningBackend | null = null;

/** 우리 화면에서 온 IPC만 받는다. */
function fromOurPage(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? "";
  if (devServerUrl !== undefined) return url.startsWith(devServerUrl);
  return url.startsWith("file://");
}

function rejected(message: string): ApiResult {
  return { ok: false, status: 400, body: { error: { code: "REQUEST_REJECTED", message } } };
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const DRAFT_FILE_NAME = /^[^\\/:*?"<>|\r\n]{1,115}\.docx$/i;
const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

const TIME_ZONE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/;
const SOURCE_EXTENSIONS = ["eml", "txt", "pdf", "docx"];

/** 파일 하나를 고르게 하고 읽는다. 취소하면 null */
async function pickOne(
  event: IpcMainInvokeEvent,
  title: string,
  filterName: string,
  extensions: string[],
): Promise<PickedFile | null> {
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = {
    title,
    properties: ["openFile"] as "openFile"[],
    filters: [{ name: filterName, extensions }],
  };
  const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  const path = picked.filePaths[0];
  if (picked.canceled || path === undefined) return null;
  return { path, content: await readFile(path) };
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

  // B-07 새 버전: 파일 하나를 고르게 하고 currentVersion과 함께 올린다.
  ipcMain.handle(
    "roby:add-document-version",
    async (event, documentId: unknown, currentVersion: unknown): Promise<ApiResult | { canceled: true }> => {
      if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
      if (!isId(documentId) || !isPositiveInt(currentVersion)) return rejected("요청 형식이 아닙니다.");
      try {
        const file = await pickOne(event, "새 버전으로 올릴 파일", "문서·이미지", DOCUMENT_EXTENSIONS);
        if (file === null) return { canceled: true };
        if (backend === null) return unavailable();
        const form = buildSingleFileForm(file, DOCUMENT_EXTENSIONS, { currentVersion: String(currentVersion) });
        return await uploadToBackend(backend, `/vault/documents/${documentId}/versions`, form);
      } catch (e) {
        return rejected(e instanceof Error ? e.message : "파일을 읽지 못했습니다.");
      }
    },
  );

  // C-01 원문 파일: 메일(.eml 등)이나 공지 파일을 출처로 등록한다. 제목은 파일 이름에서 확장자를 뺀 것.
  ipcMain.handle("roby:add-source-file", async (event, kind: unknown): Promise<ApiResult | { canceled: true }> => {
    if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
    if (kind !== "MAIL" && kind !== "NOTICE") return rejected("요청 형식이 아닙니다.");
    try {
      const file = await pickOne(event, "일정을 찾을 메일·공지 파일", "메일·공지", SOURCE_EXTENSIONS);
      if (file === null) return { canceled: true };
      if (backend === null) return unavailable();
      const form = buildSingleFileForm(file, SOURCE_EXTENSIONS, {
        sourceType: `${kind}_FILE`,
        title: sourceTitleOf(file.path),
      });
      return await uploadToBackend(backend, "/sources", form);
    } catch (e) {
      return rejected(e instanceof Error ? e.message : "파일을 읽지 못했습니다.");
    }
  });

  // G-01 ICS 파일: 고른 .ics를 일정 후보로 만든다. 시간대가 없는 일정에는 화면이 준 시간대를 쓴다.
  ipcMain.handle("roby:import-ics-file", async (event, timeZone: unknown): Promise<ApiResult | { canceled: true }> => {
    if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
    if (typeof timeZone !== "string" || !TIME_ZONE.test(timeZone)) return rejected("요청 형식이 아닙니다.");
    try {
      const file = await pickOne(event, "가져올 ICS 파일", "캘린더(ICS)", ["ics"]);
      if (file === null) return { canceled: true };
      if (backend === null) return unavailable();
      const form = buildSingleFileForm(file, ["ics"], { defaultTimeZone: timeZone });
      return await uploadToBackend(backend, "/calendar/imports/ics", form);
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

  // D-05 초안 내보내기: 저장 위치를 고른 뒤에만 평문 사본을 받는다. 화면이 경고를 보여 준 뒤에 부른다.
  ipcMain.handle(
    "roby:export-draft",
    async (event, draftId: unknown, suggestedName: unknown): Promise<ApiResult | { canceled: true }> => {
      if (!fromOurPage(event)) return rejected("허용하지 않은 화면입니다.");
      if (!isId(draftId)) return rejected("초안 ID 형식이 아닙니다.");
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: "초안을 내보낼 위치",
        defaultPath: safeFileName(suggestedName),
        filters: [{ name: "Word 문서", extensions: ["docx"] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (picked.canceled || picked.filePath === undefined || picked.filePath === "") return { canceled: true };
      if (backend === null) return unavailable();
      const target = /\.docx$/i.test(picked.filePath) ? picked.filePath : `${picked.filePath}.docx`;
      const fileName = basename(target);
      // 백엔드는 120자 안의 .docx 이름만 받는다. 아니면 이름을 빼고 보내 기본 이름으로 기록하게 한다.
      const body = DRAFT_FILE_NAME.test(fileName)
        ? { fileName, confirmPlaintextExport: true }
        : { confirmPlaintextExport: true };
      try {
        const file = await downloadFromBackend(backend, { method: "POST", path: `/drafts/${draftId}/export`, body });
        if (!("bytes" in file)) return file;
        await writeFile(target, file.bytes);
        return { ok: true, status: 200, body: { fileName } };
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
    icon: join(__dirname, "..", "build-resources", "icon.png"),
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

// 같은 PC에서 두 번 실행하면 백엔드 두 개가 같은 DB를 열게 된다. 두 번째 실행은 첫 창을 앞으로 가져오고 끝낸다.
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();

app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win === undefined) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(async () => {
  if (!firstInstance) return;
  registerIpc();
  try {
    backend = await startBackend(
      backendLaunch({
        isPackaged: app.isPackaged,
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
        execPath: process.execPath,
        env: process.env,
        totalMemory: totalmem(),
        googleClient: app.isPackaged
          ? readBundledGoogleClient(join(process.resourcesPath, "backend", "google-client.json"))
          : null,
      }),
    );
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
