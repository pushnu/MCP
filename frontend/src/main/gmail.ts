import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { saveAttachmentCopy, listAttachmentFiles } from "./gmail-attachments";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { app, dialog, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type {
  GmailApi,
  GmailFailure,
  GmailListInput,
  GmailLoadResult,
  GmailMessage
} from "../shared/gmail";
import type {
  GoogleConnectResult,
  GoogleConnection,
  GoogleService,
  GoogleStatus
} from "../shared/google";

interface DesktopClient {
  client_id: string;
  client_secret: string;
}

interface GoogleSession {
  token: string;
  expiresAt: number;
}

interface GoogleMessage {
  id: string;
  internalDate?: string;
  snippet?: string;
  payload?: { headers?: { name: string; value: string }[] };
}

const googleScopes: Record<GoogleService, string> = {
  gmail: "https://www.googleapis.com/auth/gmail.readonly",
  calendar: "https://www.googleapis.com/auth/calendar.calendarlist.readonly"
};
const gmailMessagesUrl = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

class GmailUserError extends Error {}

class GmailRequestError extends Error {
  constructor(readonly status: number) {
    super("Gmail API 요청 실패 (HTTP " + status + ").");
  }
}

async function readDesktopClient(path: string): Promise<DesktopClient> {
  try {
    const json = await readFile(path, "utf8");
    const { installed } = JSON.parse(json.replace(/^\uFEFF/, "")) as {
      installed?: Partial<DesktopClient>;
    };
    if (
      typeof installed?.client_id === "string" &&
      installed.client_id.endsWith(".apps.googleusercontent.com") &&
      typeof installed.client_secret === "string" &&
      installed.client_secret
    ) {
      return { client_id: installed.client_id, client_secret: installed.client_secret };
    }
  } catch {
    // Use the same message for an unreadable or invalid file.
  }
  throw new GmailUserError(
    "Google Cloud에서 내려받은 데스크톱 앱용 OAuth JSON 파일을 선택해 주세요."
  );
}

async function getAuthorizationCode(
  clientId: string,
  verifier: string,
  scope: string
): Promise<{ code: string; redirectUri: string }> {
  const state = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const callback = Promise.withResolvers<string | null>();
  const server = createServer((request, response) => {
    const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
    if (
      request.method !== "GET" ||
      url?.pathname !== "/" ||
      url.searchParams.get("state") !== state
    ) {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "close"
      })
      .end("RObY 앱으로 돌아가 주세요.");
    callback.resolve(url.searchParams.get("code"));
  });

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const listening = once(server, "listening");
    server.listen(0, "127.0.0.1");
    await listening;
    const { port } = server.address() as AddressInfo;
    const redirectUri = "http://127.0.0.1:" + port + "/";
    const authorizationUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authorizationUrl.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope,
      access_type: "online",
      prompt: "select_account",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256"
    }).toString();

    await shell.openExternal(authorizationUrl.toString());
    const code = await Promise.race([
      callback.promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new GmailUserError("Google 로그인 시간이 초과됐어요.")),
          180_000
        );
      })
    ]);
    if (!code) throw new GmailUserError("Google 로그인 또는 읽기 권한이 취소됐어요.");
    return { code, redirectUri };
  } finally {
    clearTimeout(timeout);
    server.close();
  }
}

async function authorizeGoogle(client: DesktopClient, scope: string): Promise<GoogleSession> {
  const verifier = randomBytes(64).toString("base64url");
  const { code, redirectUri } = await getAuthorizationCode(client.client_id, verifier, scope);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirectUri
    }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok)
    throw new GmailUserError("Google 로그인을 마치지 못했어요. 다시 연결해 주세요.");

  const { access_token, expires_in } = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (typeof access_token !== "string" || typeof expires_in !== "number" || expires_in <= 0) {
    throw new GmailUserError("Google 로그인 응답을 확인할 수 없어요.");
  }
  return { token: access_token, expiresAt: Date.now() + expires_in * 1000 };
}

function googleRequest(url: URL, token: string, deadline?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(15_000);
  return fetch(url, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: deadline ? AbortSignal.any([timeout, deadline]) : timeout
  });
}

async function readMessage(
  id: string,
  token: string,
  deadline: AbortSignal
): Promise<GmailMessage | null> {
  const url = new URL(gmailMessagesUrl + "/" + encodeURIComponent(id));
  url.search = new URLSearchParams({
    format: "full",
    fields: "id,internalDate,snippet,payload(headers(name,value))"
  }).toString();
  const response = await googleRequest(url, token, deadline);
  if (response.status === 404) return null;
  if (!response.ok) throw new GmailRequestError(response.status);

  const message = (await response.json()) as GoogleMessage;
  const headers = new Map(
    message.payload?.headers
      ?.filter((header) => typeof header?.name === "string")
      .map(({ name, value }) => [name.toLowerCase(), value])
  );
  return {
    id: message.id,
    subject: headers.get("subject") || "(제목 없음)",
    from: headers.get("from") || "보낸 사람 정보 없음",
    to: headers.get("to") || "",
    receivedAt: Number(message.internalDate) || null,
    snippet: message.snippet || ""
  };
}

async function readGmail(
  token: string,
  query: string,
  pageToken?: string
): Promise<Extract<GmailLoadResult, { status: "ok" }>> {
  const url = new URL(gmailMessagesUrl);
  url.search = new URLSearchParams({
    maxResults: query ? "20" : "10",
    fields: "messages(id),nextPageToken"
  }).toString();
  if (query) {
    url.searchParams.set("q", query);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
  } else {
    url.searchParams.set("labelIds", "INBOX");
  }

  const response = await googleRequest(url, token);
  if (!response.ok) throw new GmailRequestError(response.status);

  const { messages = [], nextPageToken } = (await response.json()) as {
    messages?: { id: string }[];
    nextPageToken?: string;
  };
  const previews: GmailMessage[] = [];
  const failures: unknown[] = [];
  const deadline = AbortSignal.timeout(25_000);
  for (let offset = 0; offset < messages.length && !deadline.aborted; offset += 5) {
    const group = await Promise.allSettled(
      messages.slice(offset, offset + 5).map(({ id }) => readMessage(id, token, deadline))
    );
    for (const item of group) {
      if (item.status === "rejected") {
        if (item.reason instanceof GmailRequestError && item.reason.status === 401) {
          throw item.reason;
        }
        failures.push(item.reason);
      } else if (item.value) {
        previews.push(item.value);
      }
    }
  }

  if (!previews.length && failures.length) throw failures[0];
  return {
    status: "ok",
    messages: previews.sort((left, right) => (right.receivedAt ?? 0) - (left.receivedAt ?? 0)),
    unavailable: messages.length - previews.length,
    nextPageToken: query ? (nextPageToken ?? null) : null
  };
}

async function checkGoogleConnection(
  service: GoogleService,
  token: string
): Promise<string | undefined> {
  const url = new URL(
    service === "gmail"
      ? "https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress"
      : "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1&fields=kind"
  );
  const response = await googleRequest(url, token);
  if (!response.ok) throw new GmailRequestError(response.status);
  const profile = (await response.json()) as { emailAddress?: string };
  return service === "gmail" ? profile.emailAddress : undefined;
}

function errorMessage(error: unknown, service: GoogleService): string {
  const name = service === "gmail" ? "Gmail" : "Google Calendar";
  if (error instanceof GmailRequestError) {
    if (error.status === 400) return "검색 조건을 확인하고 다시 시도해 주세요.";
    if (error.status === 403) return name + " API 사용 설정과 읽기 권한을 확인해 주세요.";
    if (error.status === 429) return name + " 요청이 많아요. 잠시 후 다시 시도해 주세요.";
    return name + " 요청에 실패했어요. 잠시 후 다시 시도해 주세요.";
  }
  if (error instanceof GmailUserError) return error.message;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return name + " 응답이 지연됐어요. 잠시 후 다시 시도해 주세요.";
  }
  if (error instanceof SyntaxError) return name + " 응답을 읽지 못했어요. 다시 시도해 주세요.";
  if (error instanceof TypeError) return "Google에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.";
  return name + " 요청을 처리하지 못했어요. 다시 시도해 주세요.";
}

function isGoogleService(value: unknown): value is GoogleService {
  return value === "gmail" || value === "calendar";
}

function isGmailListInput(value: unknown): value is GmailListInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { query, pageToken } = value as GmailListInput;
  return (
    (query === undefined || typeof query === "string") &&
    (pageToken === undefined || (typeof pageToken === "string" && !!query?.trim()))
  );
}

export function registerGoogle(window: BrowserWindow, rendererUrl: string): void {
  const sessions: Partial<Record<GoogleService, GoogleSession>> = {};
  const connections: Record<GoogleService, GoogleConnection> = {
    gmail: { status: "disconnected", lastCheckedAt: null },
    calendar: { status: "disconnected", lastCheckedAt: null }
  };
  let busy = false;

  const isTrusted = (event: IpcMainInvokeEvent): boolean =>
    event.senderFrame === window.webContents.mainFrame && event.senderFrame?.url === rendererUrl;

  function getConnection(service: GoogleService): GoogleConnection {
    const session = sessions[service];
    if (session && session.expiresAt <= Date.now()) {
      delete sessions[service];
      connections[service] = { ...connections[service], status: "expired" };
    }
    return connections[service];
  }

  window.webContents.ipc.handle("google:status", (event): GoogleStatus => {
    if (!isTrusted(event)) throw new Error("Untrusted Google status request");
    return {
      gmail: getConnection("gmail"),
      calendar: getConnection("calendar"),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
    };
  });

  window.webContents.ipc.handle(
    "google:connect",
    async (event, service: unknown): Promise<GoogleConnectResult> => {
      if (!isTrusted(event) || !isGoogleService(service) || busy) return { status: "cancelled" };
      busy = true;
      const name = service === "gmail" ? "Gmail" : "Google Calendar";
      try {
        const { canceled, filePaths } = await dialog.showOpenDialog(window, {
          title: name + " 연결용 OAuth JSON 선택",
          defaultPath: app.getPath("desktop"),
          filters: [{ name: "OAuth JSON", extensions: ["json"] }],
          properties: ["openFile"]
        });
        if (canceled || !filePaths[0]) return { status: "cancelled" };

        const client = await readDesktopClient(filePaths[0]);
        const session = await authorizeGoogle(client, googleScopes[service]);
        const account = await checkGoogleConnection(service, session.token);
        sessions[service] = session;
        connections[service] = {
          status: "connected",
          lastCheckedAt: new Date().toISOString(),
          account
        };
        return { status: "ok" };
      } catch (error) {
        if (!sessions[service]) {
          connections[service] = {
            status: "error",
            lastCheckedAt: connections[service].lastCheckedAt
          };
        }
        return { status: "error", message: errorMessage(error, service) };
      } finally {
        busy = false;
      }
    }
  );

  window.webContents.ipc.handle("google:disconnect", (event, service: unknown): boolean => {
    if (!isTrusted(event) || !isGoogleService(service) || busy) return false;
    delete sessions[service];
    connections[service] = { status: "disconnected", lastCheckedAt: null };
    return true;
  });

  async function withGmail<Result>(
    event: IpcMainInvokeEvent,
    request: (token: string) => Promise<Result>
  ): Promise<Result | GmailFailure> {
    if (!isTrusted(event)) return { status: "cancelled" };
    if (busy)
      return {
        status: "error",
        message: "Gmail에서 다른 요청을 처리하고 있어요. 잠시 후 다시 시도해 주세요."
      };

    const connection = getConnection("gmail");
    const session = sessions.gmail;
    if (!session) {
      return {
        status: "auth-required",
        message:
          connection.status === "expired"
            ? "Gmail 연결이 만료됐어요. 다시 연결해 주세요."
            : "Gmail에 먼저 연결해 주세요."
      };
    }

    busy = true;
    try {
      const result = await request(session.token);
      connections.gmail = { ...connections.gmail, lastCheckedAt: new Date().toISOString() };
      return result;
    } catch (error) {
      if (error instanceof GmailRequestError && error.status === 401) {
        delete sessions.gmail;
        connections.gmail = { ...connections.gmail, status: "expired" };
        return { status: "auth-required", message: "Gmail 연결이 만료됐어요. 다시 연결해 주세요." };
      }
      return { status: "error", message: errorMessage(error, "gmail") };
    } finally {
      busy = false;
    }
  }

  window.webContents.ipc.handle("gmail:load", (event, input: unknown): Promise<GmailLoadResult> => {
    if (!isGmailListInput(input)) {
      return Promise.resolve({ status: "error", message: "검색 조건을 확인해 주세요." });
    }
    return withGmail(event, (token) =>
      readGmail(token, input.query?.trim() ?? "", input.pageToken)
    );
  });

  window.webContents.ipc.handle(
    "gmail:attachments",
    (event, messageId: unknown): ReturnType<GmailApi["attachments"]> => {
      if (!isMessageId(messageId)) return Promise.resolve({ status: "cancelled" });
      return withGmail(event, async (token) => ({
        status: "ok" as const,
        attachments: await listAttachmentFiles(messageId, (url) => gmailResponse(url, token))
      }));
    }
  );

  window.webContents.ipc.handle(
    "gmail:save-attachment",
    (event, messageId: unknown, partId: unknown): ReturnType<GmailApi["saveAttachment"]> => {
      if (!isMessageId(messageId) || typeof partId !== "string") {
        return Promise.resolve({ status: "cancelled" });
      }
      return withGmail(event, (token) =>
        saveAttachmentCopy(window, messageId, partId, (url) => gmailResponse(url, token))
      );
    }
  );
}

function isMessageId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value);
}

async function gmailResponse(url: URL, token: string): Promise<Response> {
  const response = await googleRequest(url, token);
  if (response.status === 404) throw new GmailUserError("메일이나 첨부파일을 찾을 수 없어요.");
  if (!response.ok) throw new GmailRequestError(response.status);
  return response;
}
