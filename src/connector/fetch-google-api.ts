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
    if (!res.ok) throw new GoogleHttpError(res.status);
    return res.json() as Promise<unknown>;
  }
}
