import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { backendLaunch } from "./launch";

const base = {
  isPackaged: false,
  appPath: resolve("/repo/desktop"),
  resourcesPath: resolve("/opt/RObY/resources"),
  execPath: resolve("/opt/RObY/roby"),
  env: { APPDATA: "/appdata" },
};

describe("backendLaunch", () => {
  it("개발 중에는 저장소 루트의 dist를 Electron 안의 Node로 띄운다", () => {
    expect(backendLaunch(base)).toEqual({
      nodePath: base.execPath,
      entry: join(resolve("/repo"), "dist", "main.js"),
      cwd: resolve("/repo"),
      env: { APPDATA: "/appdata", ELECTRON_RUN_AS_NODE: "1" },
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
});
