import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
interface Connection {
  port: number;
  token: string;
}

let processHandle: ChildProcessWithoutNullStreams | undefined;
let connecting: Promise<Connection> | undefined;

async function start(): Promise<Connection> {
  const entry = process.env["ROBY_BACKEND_ENTRY"];
  if (!entry) throw new Error("BACKEND_NOT_CONFIGURED");
  if (!isAbsolute(entry)) throw new Error("BACKEND_UNAVAILABLE");
  if (!(await stat(entry).catch(() => null))?.isFile()) throw new Error("BACKEND_UNAVAILABLE");
  const token = randomBytes(32).toString("hex");
  const subprocess = spawn("node", [entry], {
    cwd: dirname(entry),
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"]
  });
  processHandle = subprocess;
  subprocess.stderr.resume();
  const lines = createInterface({ input: subprocess.stdout });

  return await new Promise((resolve, reject) => {
    const fail = (): void => reject(new Error("BACKEND_UNAVAILABLE"));
    const timer = setTimeout(() => {
      subprocess.kill();
      fail();
    }, 15000);
    subprocess.once("error", () => {
      clearTimeout(timer);
      if (processHandle === subprocess) {
        processHandle = undefined;
        connecting = undefined;
      }
      fail();
    });
    subprocess.once("close", () => {
      clearTimeout(timer);
      if (processHandle === subprocess) {
        processHandle = undefined;
        connecting = undefined;
      }
      fail();
    });
    subprocess.stdin.on("error", () => {
      subprocess.kill();
      fail();
    });
    subprocess.stdin.write(token + "\n");
    lines.on("line", (line) => {
      try {
        const { event, port } = JSON.parse(line);
        if (
          (event !== undefined && event !== "ready") ||
          !Number.isInteger(port) ||
          port < 1 ||
          port > 65535
        )
          return;
        clearTimeout(timer);
        resolve({ token, port });
      } catch {
        // Ordinary startup output is not a ready signal.
      }
    });
  });
}

export async function backendRequest<T>(path: string, body?: object): Promise<T> {
  connecting ??= start().catch((error) => {
    connecting = undefined;
    throw error;
  });
  const { port, token } = await connecting;
  const response = await fetch("http://127.0.0.1:" + port + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(body ? 90000 : 10000)
  });
  if (response.ok) return (await response.json()) as T;
  const payload = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  throw new Error(
    payload?.error?.code ?? (response.status === 404 ? "NOT_FOUND" : "BACKEND_REQUEST_FAILED")
  );
}

export async function stopBackend(): Promise<void> {
  const child = processHandle;
  if (!child) return;

  await new Promise<void>((resolve) => {
    const deadline = setTimeout(() => child.kill(), 3000);
    child.once("close", () => {
      clearTimeout(deadline);
      resolve();
    });
    child.stdin.end();
  });
}
