import { Injectable } from "@nestjs/common";
import {
  GoogleAuthApi,
  GoogleHttpError,
  GoogleInvalidGrantError,
  type GoogleTokenResponse,
} from "./google-auth.api.js";
import type { GoogleOAuthClient } from "./google-oauth.config.js";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

/** 실제 Google 호출(fetch). 실패하면 상태 코드만 담은 예외를 던진다. 응답 본문·토큰은 예외에 넣지 않는다. */
@Injectable()
export class FetchGoogleAuthApi extends GoogleAuthApi {
  async exchangeCode(
    input: { code: string; codeVerifier: string; redirectUri: string; client: GoogleOAuthClient },
    signal: AbortSignal,
  ): Promise<GoogleTokenResponse> {
    const body = new URLSearchParams({
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: input.redirectUri,
      client_id: input.client.clientId,
      grant_type: "authorization_code",
    });
    if (input.client.clientSecret) body.set("client_secret", input.client.clientSecret);
    return this.tokenResponse(await fetch(TOKEN_ENDPOINT, { method: "POST", body, signal }));
  }

  private async tokenResponse(res: Response): Promise<GoogleTokenResponse> {
    if (!res.ok) throw new GoogleHttpError(res.status);
    const json = (await res.json()) as Record<string, unknown>;
    if (typeof json.access_token !== "string" || typeof json.expires_in !== "number") {
      throw new Error("google token response is malformed");
    }
    return {
      accessToken: json.access_token,
      refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
      expiresIn: json.expires_in,
      scope: typeof json.scope === "string" ? json.scope : "",
      idToken: typeof json.id_token === "string" ? json.id_token : null,
    };
  }

  async revoke(token: string, signal: AbortSignal): Promise<void> {
    const res = await fetch(REVOKE_ENDPOINT, { method: "POST", body: new URLSearchParams({ token }), signal });
    if (!res.ok) throw new GoogleHttpError(res.status);
  }

  async refresh(
    input: { refreshToken: string; client: GoogleOAuthClient },
    signal: AbortSignal,
  ): Promise<GoogleTokenResponse> {
    const body = new URLSearchParams({
      refresh_token: input.refreshToken,
      client_id: input.client.clientId,
      grant_type: "refresh_token",
    });
    if (input.client.clientSecret) body.set("client_secret", input.client.clientSecret);
    const res = await fetch(TOKEN_ENDPOINT, { method: "POST", body, signal });
    if (res.status === 400 || res.status === 401) {
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (json.error === "invalid_grant") throw new GoogleInvalidGrantError();
    }
    return this.tokenResponse(res);
  }
}
