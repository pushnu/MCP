import { describe, expect, it, vi } from "vitest";
import { callBackend, readyPort, unavailable, uploadToBackend } from "./backend";

const conn = { port: 5000, token: "test-token" };

function fakeFetch(status: number, text: string) {
  return vi.fn(async () => new Response(text === "" ? null : text, { status }));
}

describe("readyPort", () => {
  it("준비 알림이면 포트를 준다", () => {
    expect(readyPort('{"event":"ready","port":51234}')).toBe(51234);
  });

  it.each([
    "",
    "listening",
    '{"event":"ready"}',
    '{"event":"ready","port":"80"}',
    '{"event":"ready","port":0}',
    '{"event":"other","port":80}',
  ])("준비 알림이 아니면 null: %s", (line) => {
    expect(readyPort(line)).toBeNull();
  });
});

describe("callBackend", () => {
  it("GET은 토큰만 붙이고 본문을 보내지 않는다", async () => {
    const fetchImpl = fakeFetch(200, '{"vault":"UNLOCKED"}');
    const res = await callBackend(conn, { method: "GET", path: "/status", body: { x: 1 } }, fetchImpl);
    expect(res).toEqual({ ok: true, status: 200, body: { vault: "UNLOCKED" } });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("http://127.0.0.1:5000/api/status");
    expect(init.headers).toEqual({ Authorization: "Bearer test-token" });
    expect(init.body).toBeUndefined();
  });

  it("GET이 아니면 JSON 본문을 보낸다", async () => {
    const fetchImpl = fakeFetch(201, '{"id":"evt_1"}');
    await callBackend(conn, { method: "POST", path: "/events", body: { title: "직무교육" } }, fetchImpl);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Authorization: "Bearer test-token", "Content-Type": "application/json" });
    expect(init.body).toBe('{"title":"직무교육"}');
  });

  it("빈 본문이나 JSON이 아닌 본문은 null로 준다", async () => {
    expect((await callBackend(conn, { method: "DELETE", path: "/a" }, fakeFetch(204, ""))).body).toBeNull();
    expect((await callBackend(conn, { method: "GET", path: "/a" }, fakeFetch(500, "<html>"))).body).toBeNull();
  });

  it("오류 응답도 상태와 본문을 그대로 넘긴다", async () => {
    const res = await callBackend(
      conn,
      { method: "GET", path: "/mail/messages" },
      fakeFetch(423, '{"error":{"code":"VAULT_LOCKED","message":"잠겨 있습니다."}}'),
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(423);
    expect(res.body).toEqual({ error: { code: "VAULT_LOCKED", message: "잠겨 있습니다." } });
  });
});

describe("uploadToBackend", () => {
  it("multipart 본문에 Content-Type을 직접 붙이지 않는다", async () => {
    const fetchImpl = fakeFetch(201, '{"items":[]}');
    const form = new FormData();
    await uploadToBackend(conn, "/documents", form, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("http://127.0.0.1:5000/api/documents");
    expect(init.headers).toEqual({ Authorization: "Bearer test-token" });
    expect(init.body).toBe(form);
  });
});

describe("unavailable", () => {
  it("백엔드 오류와 같은 모양을 준다", () => {
    const res = unavailable();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(0);
    expect(res.body).toMatchObject({ error: { code: "BACKEND_UNAVAILABLE" } });
  });
});
