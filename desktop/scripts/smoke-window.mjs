// 설치본(roby.exe)의 창을 실제로 띄워 첫 사용 흐름을 조작해 본다. 백엔드만 보는 smoke-backend.mjs 다음 단계다.
// 사용: node scripts/smoke-window.mjs release/win-unpacked/roby.exe [스크린샷 폴더]
// 설치본은 inspect 인자를 막아 두었으므로(electronFuses) Chromium 원격 디버깅 포트로 붙는다.
// 임시 폴더의 빈 DB와 프로필을 쓰고 끝나면 지운다. 네트워크는 127.0.0.1만 쓴다. 자료는 가상 인물 김로비만 쓴다.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const exe = resolve(process.argv[2] ?? "");
const shots = resolve(process.argv[3] ?? "release/smoke-window");
const dir = mkdtempSync(join(tmpdir(), "roby-window-"));
const PASSWORD = "roby-smoke-pass-1";
mkdirSync(shots, { recursive: true });

/** 비어 있는 127.0.0.1 포트 하나를 고른다. */
function freePort() {
  return new Promise((ok, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => ok(port));
    });
  });
}

const port = await freePort();
// 리눅스 컨테이너(root)에서 확인할 때만 Chromium 샌드박스를 끈다. Windows CI에서는 그대로 둔다.
const extra = process.platform === "linux" ? ["--no-sandbox"] : [];
const child = spawn(exe, [...extra, `--remote-debugging-port=${port}`, `--user-data-dir=${join(dir, "profile")}`], {
  env: { ...process.env, ROBY_DB_PATH: join(dir, "smoke.db") },
  stdio: "ignore",
});
let exited = false;
child.on("exit", () => {
  exited = true;
});

const errors = [];
let browser;
try {
  const endpoint = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (exited) throw new Error("창이 뜨기 전에 앱이 끝났습니다.");
    if (i >= 120) throw new Error("60초 안에 창이 뜨지 않았습니다.");
    try {
      if ((await fetch(`${endpoint}/json/version`)).ok) break;
    } catch {
      // 아직 포트가 열리지 않았다.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(30_000);
  let n = 0;
  const step = async (name) => {
    n += 1;
    console.log(`✓ ${name}`);
    await page.screenshot({ path: join(shots, `${String(n).padStart(2, "0")}-${name}.png`) });
  };

  await page.getByRole("heading", { name: "내 자료 보관함 만들기" }).waitFor({ timeout: 60_000 });
  await step("보관함 만들기 화면");
  await page.getByLabel("비밀번호", { exact: true }).fill(PASSWORD);
  await page.getByLabel("비밀번호 확인").fill(PASSWORD);
  await page.getByRole("button", { name: "보관함 만들기" }).click();
  await page.getByRole("heading", { name: "Gmail" }).waitFor();
  await step("작업 화면");

  await page.getByRole("button", { name: "붙여넣기" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("제목").fill("직무교육 안내");
  await dialog.getByLabel("본문").fill("김로비 님, 12월 15일 오후 2시에 직무교육이 있습니다.");
  await dialog.getByRole("button", { name: "등록" }).click();
  await page.getByRole("heading", { name: "직무교육 안내" }).waitFor();
  await step("공지 붙여넣기");

  for (const name of ["일정", "내 자료", "처리 기록", "알림", "설정"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("heading", { name, exact: true }).first().waitFor();
    await step(`${name} 화면`);
  }

  await page.getByRole("button", { name: "지금 잠그기" }).click();
  await page.getByRole("heading", { name: "보관함 잠금 해제" }).waitFor();
  await page.getByLabel("비밀번호", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "잠금 해제" }).click();
  await page.getByRole("heading", { name: "설정", exact: true }).waitFor();
  await step("잠금 해제 뒤");

  if (errors.length > 0) throw new Error(`화면 오류 ${errors.length}개: ${errors[0]}`);
  console.log(`창 확인 완료: 스크린샷 ${n}장 (${shots})`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (!exited) {
    // Windows에서는 백엔드 자식 프로세스까지 함께 끝낸다.
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else child.kill();
  }
  await new Promise((r) => setTimeout(r, 1000));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
