import { Injectable } from "@nestjs/common";
import { GoogleApi } from "./google-api.js";
import { GoogleHttpError } from "./google-auth.api.js";

/** 실제 Google REST 호출(fetch, GET만). 실패하면 상태 코드만 담은 GoogleHttpError */
@Injectable()
export class FetchGoogleApi extends GoogleApi {
  async get(url: string, accessToken: string, signal: AbortSignal): Promise<unknown> {
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      signal,
    });
    if (!res.ok) throw new GoogleHttpError(res.status, res.status === 403 && (await isApiDisabled(res)));
    return res.json() as Promise<unknown>;
  }
}

/** API를 켜지 않은 프로젝트에 Google이 주는 이유 코드(새 형식, 예전 형식) */
const DISABLED_REASONS = new Set(["SERVICE_DISABLED", "accessNotConfigured"]);

/** 403 본문에서 이유 코드만 읽는다. 본문은 다른 곳에 남기지 않는다. */
async function isApiDisabled(res: Response): Promise<boolean> {
  try {
    const body = (await res.json()) as {
      error?: { details?: { reason?: unknown }[]; errors?: { reason?: unknown }[] };
    };
    const reasons = [...(body.error?.details ?? []), ...(body.error?.errors ?? [])].map((d) => d?.reason);
    return reasons.some((r) => typeof r === "string" && DISABLED_REASONS.has(r));
  } catch {
    return false;
  }
}
