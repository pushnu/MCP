import { vi } from "vitest";
import type { ApiRequest, ApiResult, RobyBridge } from "../api/bridge";

type Handler = (req: ApiRequest) => ApiResult | undefined;

export const ok = (body: unknown): ApiResult => ({ ok: true, status: 200, body });
export const fail = (status: number, code: string, message: string): ApiResult => ({
  ok: false,
  status,
  body: { error: { code, message } },
});

const status = (vault: "UNINITIALIZED" | "LOCKED" | "UNLOCKED") =>
  ok({ vault: { status: vault }, ai: { configured: true } });

/**
 * 시험용 window.roby. 실제 Main·백엔드 없이 경로별로 정한 응답을 준다.
 * handler가 undefined를 주면 빈 목록을 준다.
 */
export function installFakeBridge(
  options: { vault?: "UNINITIALIZED" | "LOCKED" | "UNLOCKED"; handler?: Handler } = {},
) {
  let vault = options.vault ?? "UNLOCKED";
  const request = vi.fn(async (req: ApiRequest): Promise<ApiResult> => {
    const custom = options.handler?.(req);
    if (custom !== undefined) return custom;
    if (req.path === "/system/status") return status(vault);
    if (req.path === "/vault/unlock") {
      vault = "UNLOCKED";
      return ok({ status: "UNLOCKED" });
    }
    return ok({ items: [], nextCursor: null });
  });
  const roby: RobyBridge = {
    request,
    addDocuments: vi.fn(async () => ({ canceled: true as const })),
    addDocumentVersion: vi.fn(async () => ({ canceled: true as const })),
    addSourceFile: vi.fn(async () => ({ canceled: true as const })),
    importIcsFile: vi.fn(async () => ({ canceled: true as const })),
    exportDraft: vi.fn(async () => ({ canceled: true as const })),
    documentFile: vi.fn(async () => fail(404, "DOCUMENT_NOT_FOUND", "문서를 찾을 수 없습니다.")),
    exportDocument: vi.fn(async () => ({ canceled: true as const })),
    openGoogleAuth: vi.fn(async () => true),
    appInfo: vi.fn(async () => ({ startedAt: "2026-12-09T12:00:00.000Z", backendReady: true })),
  };
  window.roby = roby;
  return { roby, request };
}

/** 지금까지 보낸 요청 중 path가 같은 것. */
export function requestsTo(request: ReturnType<typeof installFakeBridge>["request"], path: string): ApiRequest[] {
  return request.mock.calls.map(([req]) => req).filter((req) => req.path === path);
}
