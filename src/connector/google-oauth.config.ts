/** Google OAuth 클라이언트 설정. 환경 설정에서만 읽고 코드에 넣지 않는다. 없으면 null */
export const GOOGLE_OAUTH_CLIENT = Symbol("GOOGLE_OAUTH_CLIENT");

export interface GoogleOAuthClient {
  clientId: string;
  /** 데스크톱 앱 클라이언트의 secret(공개 클라이언트라 비밀이 아니다). 없으면 PKCE만 쓴다. */
  clientSecret: string | null;
}

/** ROBY_GOOGLE_CLIENT_ID, ROBY_GOOGLE_CLIENT_SECRET */
export function googleOAuthClientFromEnv(env: NodeJS.ProcessEnv = process.env): GoogleOAuthClient | null {
  const clientId = env.ROBY_GOOGLE_CLIENT_ID?.trim();
  if (!clientId) return null;
  const secret = env.ROBY_GOOGLE_CLIENT_SECRET?.trim();
  return { clientId, clientSecret: secret ? secret : null };
}
