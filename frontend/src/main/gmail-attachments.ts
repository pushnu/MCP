import { mkdtemp, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { app, dialog, type BrowserWindow } from "electron";
import type { GmailApi, GmailAttachment } from "../shared/gmail";

interface MimePart {
  filename?: string;
  body?: { size?: number; attachmentId?: string; data?: string };
  parts?: MimePart[];
}

interface AttachmentPart extends GmailAttachment {
  attachmentId?: string;
  encoded?: string;
}

type GmailFetch = (url: URL) => Promise<Response>;
const endpoint = "https://gmail.googleapis.com/gmail/v1/users/me/messages/";

async function getAttachments(messageId: string, request: GmailFetch): Promise<AttachmentPart[]> {
  const url = new URL(endpoint + encodeURIComponent(messageId));
  url.searchParams.set("format", "full");
  url.searchParams.set("fields", "payload(filename,body,parts)");
  const response = await request(url);
  const { payload } = (await response.json()) as { payload?: MimePart };
  const parts: AttachmentPart[] = [];

  function visit(part: MimePart, id: string): void {
    const name = part.filename?.trim();
    const body = part.body;
    if (name && body && (body.attachmentId || typeof body.data === "string" || body.size === 0)) {
      parts.push({
        id,
        name,
        size: body.size ?? 0,
        attachmentId: body.attachmentId,
        encoded: body.data
      });
    }
    part.parts?.forEach((child, index) => visit(child, id + "." + index));
  }

  if (payload) visit(payload, "0");
  return parts;
}

export async function listAttachmentFiles(
  messageId: string,
  request: GmailFetch
): Promise<GmailAttachment[]> {
  return (await getAttachments(messageId, request)).map(({ id, name, size }) => ({
    id,
    name,
    size
  }));
}

export async function saveAttachmentCopy(
  window: BrowserWindow,
  messageId: string,
  partId: string,
  request: GmailFetch
): ReturnType<GmailApi["saveAttachment"]> {
  const file = (await getAttachments(messageId, request)).find((part) => part.id === partId);
  if (!file)
    return {
      status: "error",
      message: "첨부파일을 찾을 수 없어요. 첨부파일 목록을 다시 열어 주세요."
    };

  const safeName = basename(file.name.replaceAll("\\", "/")).replace(/[<>:"|?*]/g, "_");
  const destination = await dialog.showSaveDialog(window, {
    title: "Gmail 첨부파일 저장",
    defaultPath: join(
      app.getPath("downloads"),
      safeName && safeName !== ".." && safeName !== "." ? safeName : "attachment"
    )
  });
  if (destination.canceled || !destination.filePath) return { status: "cancelled" };

  let encoded = file.encoded ?? "";
  if (file.attachmentId) {
    const url = new URL(
      endpoint +
        encodeURIComponent(messageId) +
        "/attachments/" +
        encodeURIComponent(file.attachmentId)
    );
    const response = await request(url);
    const result = (await response.json()) as { data?: string };
    if (typeof result.data !== "string") {
      return { status: "error", message: "Gmail에서 첨부파일 내용을 가져오지 못했어요." };
    }
    encoded = result.data;
  }
  const bytes = Buffer.from(encoded, "base64url");
  if (bytes.length !== file.size) {
    return { status: "error", message: "받은 첨부파일의 크기가 달라요. 다시 저장해 주세요." };
  }

  const folder = await mkdtemp(join(dirname(destination.filePath), ".roby-attachment-"));
  const output = join(folder, "data");
  try {
    await writeFile(output, bytes, { flag: "wx" });
    await rename(output, destination.filePath);
  } finally {
    await unlink(output).catch(() => undefined);
    await rmdir(folder).catch(() => undefined);
  }
  return { status: "ok" };
}
