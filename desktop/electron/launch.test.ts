import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { backendLaunch, readBundledGoogleClient } from "./launch";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const base = {
  isPackaged: false,
  appPath: resolve("/repo/desktop"),
  resourcesPath: resolve("/opt/RObY/resources"),
  execPath: resolve("/opt/RObY/roby"),
  env: { APPDATA: "/appdata", ROBY_OLLAMA_MODEL: "qwen3:8b" },
  totalMemory: 16 * 2 ** 30,
  googleClient: null,
};

describe("backendLaunch", () => {
  it("개발 중에는 저장소 루트의 dist를 Electron 안의 Node로 띄운다", () => {
    expect(backendLaunch(base)).toEqual({
      nodePath: base.execPath,
      entry: join(resolve("/repo"), "dist", "main.js"),
      cwd: resolve("/repo"),
      env: { APPDATA: "/appdata", ROBY_OLLAMA_MODEL: "qwen3:8b", ELECTRON_RUN_AS_NODE: "1" },
    });
  });

  it("설치본은 resources/backend를 쓴다", () => {
    const o = backendLaunch({ ...base, isPackaged: true });
    expect(o.cwd).toBe(join(base.resourcesPath, "backend"));
    expect(o.entry).toBe(join(base.resourcesPath, "backend", "dist", "main.js"));
    expect(o.nodePath).toBe(base.execPath);
  });

  it("ROBY_NODE_PATH를 주면 그 Node를 쓰고 ELECTRON_RUN_AS_NODE는 넘기지 않는다", () => {
    const env = { ROBY_NODE_PATH: "/usr/bin/node", ROBY_BACKEND_ENTRY: "/x/main.js", ELECTRON_RUN_AS_NODE: "1" };
    const o = backendLaunch({ ...base, env });
    expect(o.nodePath).toBe("/usr/bin/node");
    expect(o.entry).toBe("/x/main.js");
    expect(o.env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
  });

  it("AI 모델을 정하지 않았으면 메모리에 맞는 모델을 고른다", () => {
    const env = { APPDATA: "/appdata" };
    expect(backendLaunch({ ...base, env, totalMemory: 15.5 * 2 ** 30 }).env.ROBY_OLLAMA_MODEL).toBe("qwen3:8b");
    expect(backendLaunch({ ...base, env, totalMemory: 7.7 * 2 ** 30 }).env.ROBY_OLLAMA_MODEL).toBe("qwen3:4b");
    expect(backendLaunch({ ...base, env: { ROBY_OLLAMA_MODEL: "gemma3:4b" } }).env.ROBY_OLLAMA_MODEL).toBe("gemma3:4b");
  });

  it("설치본에 넣은 Google 클라이언트를 백엔드에 넘기고, 환경 변수가 있으면 그것을 쓴다", () => {
    const googleClient = { clientId: "bundled.apps.googleusercontent.com", clientSecret: "bundled-secret" };
    const o = backendLaunch({ ...base, googleClient });
    expect(o.env.ROBY_GOOGLE_CLIENT_ID).toBe("bundled.apps.googleusercontent.com");
    expect(o.env.ROBY_GOOGLE_CLIENT_SECRET).toBe("bundled-secret");

    const mine = backendLaunch({
      ...base,
      googleClient,
      env: { ROBY_GOOGLE_CLIENT_ID: "mine.apps.googleusercontent.com" },
    });
    expect(mine.env.ROBY_GOOGLE_CLIENT_ID).toBe("mine.apps.googleusercontent.com");
    expect(mine.env).not.toHaveProperty("ROBY_GOOGLE_CLIENT_SECRET");
  });
});

describe("readBundledGoogleClient", () => {
  const dir = mkdtempSync(join(tmpdir(), "roby-google-"));
  const file = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };

  it("설치본의 클라이언트 파일을 읽는다", () => {
    const path = file("ok.json", JSON.stringify({ clientId: "id.apps.googleusercontent.com", clientSecret: "s" }));
    expect(readBundledGoogleClient(path)).toEqual({ clientId: "id.apps.googleusercontent.com", clientSecret: "s" });
    const noSecret = file("no-secret.json", JSON.stringify({ clientId: "id.apps.googleusercontent.com" }));
    expect(readBundledGoogleClient(noSecret)).toEqual({
      clientId: "id.apps.googleusercontent.com",
      clientSecret: null,
    });
  });

  it("파일이 없거나 형식이 틀리면 null이다", () => {
    expect(readBundledGoogleClient(join(dir, "missing.json"))).toBeNull();
    expect(readBundledGoogleClient(file("bad.json", "{"))).toBeNull();
    expect(readBundledGoogleClient(file("empty.json", JSON.stringify({ clientId: " " })))).toBeNull();
  });
});
