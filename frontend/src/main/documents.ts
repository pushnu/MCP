import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  type DecipherGCM
} from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile
} from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { app, dialog, safeStorage, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type {
  DocumentInfo,
  DocumentPreviewContent,
  DocumentAction,
  DocumentResult,
  DocumentsApi,
  OfficePreviewFormat
} from "../shared/documents";

interface StoredDocument extends DocumentInfo {
  key: string;
  iv: string;
  tag: string;
}

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const metadataFile = "metadata.bin";
const contentFile = "content.bin";
const officeFormats = new Map<string, OfficePreviewFormat>([
  [".docx", "docx"],
  [".xlsx", "xlsx"],
  [".pptx", "pptx"],
  [".hwpx", "hwpx"]
]);
const textFormats = new Set([
  ".txt",
  ".csv",
  ".tsv",
  ".md",
  ".json",
  ".log",
  ".html",
  ".htm",
  ".xml"
]);
const mediaFormats = new Map<string, { kind: "audio" | "video"; mime: string }>([
  [".mp3", { kind: "audio", mime: "audio/mpeg" }],
  [".wav", { kind: "audio", mime: "audio/wav" }],
  [".flac", { kind: "audio", mime: "audio/flac" }],
  [".m4a", { kind: "audio", mime: "audio/mp4" }],
  [".ogg", { kind: "audio", mime: "audio/ogg" }],
  [".mp4", { kind: "video", mime: "video/mp4" }],
  [".webm", { kind: "video", mime: "video/webm" }],
  [".mov", { kind: "video", mime: "video/quicktime" }]
]);
const imageFormats = [
  {
    extensions: [".jpg", ".jpeg"],
    mime: "image/jpeg",
    matches: (head: string) => head.startsWith("ffd8ff")
  },
  {
    extensions: [".png"],
    mime: "image/png",
    matches: (head: string) => head.startsWith("89504e470d0a1a0a")
  },
  {
    extensions: [".gif"],
    mime: "image/gif",
    matches: (head: string) => head.startsWith("474946383761") || head.startsWith("474946383961")
  },
  {
    extensions: [".webp"],
    mime: "image/webp",
    matches: (head: string) => head.startsWith("52494646") && head.slice(16, 24) === "57454250"
  },
  { extensions: [".bmp"], mime: "image/bmp", matches: (head: string) => head.startsWith("424d") }
];
const protectionMessage = "이 PC에서 암호화 저장소를 열 수 없어요.";

function publicInfo({ id, name, size, addedAt }: StoredDocument): DocumentInfo {
  return { id, name, size, addedAt };
}

async function readDocument(folder: string, id: string): Promise<StoredDocument> {
  const encrypted = await readFile(join(folder, id, metadataFile));
  const { result } = await safeStorage.decryptStringAsync(encrypted);
  const document = JSON.parse(result) as StoredDocument;
  if (
    document.id !== id ||
    typeof document.name !== "string" ||
    !document.name ||
    document.name !== basename(document.name) ||
    document.name === "." ||
    document.name === ".." ||
    !Number.isSafeInteger(document.size) ||
    document.size < 0 ||
    !Number.isFinite(Date.parse(document.addedAt)) ||
    Buffer.from(document.key, "base64").length !== 32 ||
    Buffer.from(document.iv, "base64").length !== 12 ||
    Buffer.from(document.tag, "base64").length !== 16
  ) {
    throw new Error("Invalid document metadata");
  }
  return document;
}

async function addDocument(folder: string, file: string): Promise<DocumentInfo> {
  const id = randomUUID();
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const source = await open(file, "r");
  try {
    if (!(await source.stat()).isFile()) throw new Error("Not a file");

    const staging = await mkdtemp(join(folder, ".import-"));
    try {
      const encryptedPath = join(staging, contentFile);
      await pipeline(
        source.createReadStream(),
        cipher,
        createWriteStream(encryptedPath, { flags: "wx" })
      );
      const document: StoredDocument = {
        id,
        name: basename(file),
        size: (await stat(encryptedPath)).size,
        addedAt: new Date().toISOString(),
        key: key.toString("base64"),
        iv: iv.toString("base64"),
        tag: cipher.getAuthTag().toString("base64")
      };
      const protectedMetadata = await safeStorage.encryptStringAsync(JSON.stringify(document));
      await writeFile(join(staging, metadataFile), protectedMetadata, { flag: "wx" });
      await rename(staging, join(folder, id));
      return publicInfo(document);
    } catch (error) {
      await Promise.allSettled([
        unlink(join(staging, contentFile)),
        unlink(join(staging, metadataFile))
      ]);
      await rmdir(staging).catch(() => undefined);
      throw error;
    }
  } finally {
    await source.close();
  }
}

function createDocumentDecipher(document: StoredDocument): DecipherGCM {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(document.key, "base64"),
    Buffer.from(document.iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(document.tag, "base64"));
  return decipher;
}

async function readPreview(
  folder: string,
  document: StoredDocument
): Promise<DocumentResult<DocumentPreviewContent>> {
  const extension = extname(document.name).toLowerCase();
  const image = imageFormats.find(({ extensions }) => extensions.includes(extension));
  const office = officeFormats.get(extension);
  const pdf = extension === ".pdf";
  const media = mediaFormats.get(extension);
  const textFile = textFormats.has(extension);
  if (!image && !office && !pdf && !media && !textFile) {
    return {
      status: "error",
      message: "이 파일 형식은 RObY에서 미리 볼 수 없어요. 내보낸 뒤 해당 프로그램에서 열어 주세요."
    };
  }
  const limit = textFile ? 1 : 40;
  if (document.size > limit * 1024 ** 2) {
    return {
      status: "error",
      message: limit + " MB 이하 파일을 미리 볼 수 있어요. 이 파일은 내보낸 뒤 열어 주세요."
    };
  }

  const encrypted = await open(join(folder, document.id, contentFile), "r");
  let ciphertext: Buffer;
  try {
    const info = await encrypted.stat();
    if (!info.isFile() || info.size !== document.size) throw new Error("Invalid content size");
    const chunks: Buffer[] = [];
    // Read at most one byte beyond the recorded size to detect a changed file.
    for await (const chunk of encrypted.createReadStream({ start: 0, end: document.size })) {
      chunks.push(chunk);
    }
    ciphertext = Buffer.concat(chunks);
    if (ciphertext.length !== document.size) throw new Error("Invalid content size");
  } finally {
    await encrypted.close();
  }

  const decipher = createDocumentDecipher(document);
  const bytes = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  if (pdf) {
    if (!bytes.subarray(0, 1024).includes("%PDF-")) {
      return { status: "error", message: "PDF 파일 형식을 확인할 수 없어요." };
    }
    return { status: "ok", data: { kind: "pdf", bytes: Uint8Array.from(bytes).buffer } };
  }
  if (office) {
    if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) {
      return { status: "error", message: "문서 형식이 올바르지 않거나 암호가 설정된 파일이에요." };
    }
    return {
      status: "ok",
      data: { kind: "office", format: office, bytes: Uint8Array.from(bytes).buffer }
    };
  }
  if (media) {
    return { status: "ok", data: { ...media, bytes: Uint8Array.from(bytes).buffer } };
  }
  if (image) {
    if (!image.matches(bytes.subarray(0, 12).toString("hex"))) {
      return { status: "error", message: "이미지 형식을 확인할 수 없어요." };
    }
    return {
      status: "ok",
      data: { kind: "image", mime: image.mime, bytes: Uint8Array.from(bytes).buffer }
    };
  }

  const bom = bytes.subarray(0, 2).toString("hex");
  const encoding = bom === "fffe" ? "utf-16le" : bom === "feff" ? "utf-16be" : "utf-8";
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return { status: "ok", data: { kind: "text", text } };
  } catch {
    return {
      status: "error",
      message: "이 텍스트 파일의 인코딩을 읽을 수 없어요. 내보낸 뒤 열어 주세요."
    };
  }
}

async function saveCopy(
  folder: string,
  document: StoredDocument,
  destination: string
): Promise<void> {
  const [vaultPath, targetFolder] = await Promise.all([
    realpath(folder),
    realpath(dirname(destination))
  ]);
  const distance = relative(vaultPath, targetFolder);
  if (
    distance === "" ||
    (!isAbsolute(distance) && distance !== ".." && !distance.startsWith(".." + sep))
  ) {
    throw new Error("Export target is in the vault");
  }

  const staging = await mkdtemp(join(targetFolder, ".roby-export-"));
  const output = join(staging, "data");
  try {
    await pipeline(
      createReadStream(join(folder, document.id, contentFile)),
      createDocumentDecipher(document),
      createWriteStream(output, { flags: "wx", mode: 0o600 })
    );
    await rename(output, destination);
  } finally {
    await unlink(output).catch(() => undefined);
    await rmdir(staging).catch(() => undefined);
  }
}

export function registerDocuments(window: BrowserWindow, rendererUrl: string): void {
  const folder = join(app.getPath("userData"), "protected-documents");
  const trash = join(folder, ".trash");
  let busy = false;
  const trusted = (event: IpcMainInvokeEvent): boolean =>
    event.senderFrame === window.webContents.mainFrame && event.senderFrame?.url === rendererUrl;

  async function protect<T>(
    event: IpcMainInvokeEvent,
    message: string,
    operation: () => Promise<DocumentResult<T>>
  ): Promise<DocumentResult<T>> {
    if (!trusted(event)) return { status: "cancelled" };
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) {
        return { status: "error", message: protectionMessage };
      }
      return await operation();
    } catch {
      return { status: "error", message };
    }
  }

  window.webContents.ipc.handle(
    "documents:list",
    (event, location: unknown = "library"): ReturnType<DocumentsApi["list"]> =>
      protect(event, "보관한 자료를 불러오지 못했어요. 다시 열어 주세요.", async () => {
        const source = location === "trash" ? trash : folder;
        const entries = await readdir(source, { withFileTypes: true }).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return [];
            throw error;
          }
        );
        const documents: DocumentInfo[] = [];
        let skipped = 0;
        for (const entry of entries) {
          if (!entry.isDirectory() || !idPattern.test(entry.name)) continue;
          try {
            documents.push(publicInfo(await readDocument(source, entry.name)));
          } catch {
            skipped++;
          }
        }
        documents.sort((first, second) => second.addedAt.localeCompare(first.addedAt));
        return { status: "ok", data: { documents, skipped } };
      })
  );

  window.webContents.ipc.handle("documents:add", (event): ReturnType<DocumentsApi["add"]> =>
    protect<{ added: DocumentInfo[]; failed: number }>(
      event,
      "자료 추가를 완료하지 못했어요. 파일 접근 권한을 확인해 주세요.",
      async () => {
        if (busy) return { status: "cancelled" };
        busy = true;
        try {
          const selection = await dialog.showOpenDialog(window, {
            title: "RObY에 보관할 파일 선택",
            properties: ["openFile", "multiSelections"]
          });
          if (selection.canceled || !selection.filePaths.length) return { status: "cancelled" };

          await mkdir(folder, { recursive: true });
          const added: DocumentInfo[] = [];
          let failed = 0;
          for (const file of selection.filePaths) {
            try {
              added.push(await addDocument(folder, file));
            } catch {
              failed++;
            }
          }
          return { status: "ok", data: { added, failed } };
        } finally {
          busy = false;
        }
      }
    )
  );

  window.webContents.ipc.handle(
    "documents:preview",
    (event, id: unknown): ReturnType<DocumentsApi["preview"]> =>
      protect<DocumentPreviewContent>(
        event,
        "파일을 미리 볼 수 없어요. 다시 시도해 주세요.",
        async () => {
          if (typeof id !== "string" || !idPattern.test(id)) return { status: "cancelled" };
          return readPreview(folder, await readDocument(folder, id));
        }
      )
  );

  window.webContents.ipc.handle(
    "documents:export",
    (event, id: unknown): ReturnType<DocumentsApi["export"]> =>
      protect<null>(
        event,
        "파일을 내보내지 못했어요. 자료와 저장 위치를 확인해 주세요.",
        async () => {
          if (busy || typeof id !== "string" || !idPattern.test(id)) return { status: "cancelled" };
          busy = true;
          try {
            const document = await readDocument(folder, id);
            const exportLocation = await dialog.showSaveDialog(window, {
              title: "보관한 파일의 복사본 저장",
              defaultPath: join(app.getPath("downloads"), document.name)
            });
            if (exportLocation.canceled || !exportLocation.filePath) return { status: "cancelled" };

            await saveCopy(folder, document, exportLocation.filePath);
            return { status: "ok", data: null };
          } finally {
            busy = false;
          }
        }
      )
  );

  const changeErrors: Record<DocumentAction, string> = {
    trash: "휴지통으로 옮기지 못했어요. 다시 시도해 주세요.",
    restore: "자료를 복원하지 못했어요. 다시 시도해 주세요.",
    purge: "자료를 영구 삭제하지 못했어요. 다시 시도해 주세요."
  };
  window.webContents.ipc.handle(
    "documents:change",
    async (event, id: unknown, action: unknown): ReturnType<DocumentsApi["change"]> => {
      if (
        typeof id !== "string" ||
        !idPattern.test(id) ||
        (action !== "trash" && action !== "restore" && action !== "purge")
      )
        return { status: "cancelled" };

      return protect<null>(event, changeErrors[action], async () => {
        if (busy) return { status: "cancelled" };
        busy = true;
        try {
          if (action === "purge") {
            const trashPath = join(await realpath(folder), ".trash");
            const entry = join(trashPath, id);
            if ((await realpath(join(trash, id))) !== entry) throw new Error("Invalid trash item");
            const file = await readDocument(trash, id);
            const answer = await dialog.showMessageBox(window, {
              type: "warning",
              title: "파일 영구 삭제",
              message: "“" + file.name + "”을(를) 영구 삭제할까요?",
              detail: "영구 삭제한 자료는 복원할 수 없어요.",
              buttons: ["취소", "영구 삭제"],
              defaultId: 0,
              cancelId: 0,
              noLink: true
            });
            if (answer.response !== 1) return { status: "cancelled" };
            if ((await realpath(entry)) !== entry) throw new Error("Trash item changed");
            await rm(entry, { recursive: true, force: false, maxRetries: 2 });
          } else {
            const from = action === "trash" ? folder : trash;
            const to = action === "trash" ? trash : folder;
            await mkdir(to, { recursive: true });
            await rename(join(from, id), join(to, id));
          }
          return { status: "ok", data: null };
        } finally {
          busy = false;
        }
      });
    }
  );
}
