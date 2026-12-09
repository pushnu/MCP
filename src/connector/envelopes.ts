/** Google 권한 이름 */
export const GOOGLE_SCOPES = {
  GMAIL_READ: "https://www.googleapis.com/auth/gmail.readonly",
  CALENDAR_READ: "https://www.googleapis.com/auth/calendar.readonly",
} as const;

export type GoogleFeature = keyof typeof GOOGLE_SCOPES;

/** connectors.account_ciphertext: 연결한 계정. AAD = "connectors|google|1|account" */
export interface AccountEnvelope {
  email: string;
}

/** connectors.token_ciphertext: OAuth 토큰. AAD = "connectors|google|1|token". 응답·로그에 넣지 않는다. */
export interface TokenEnvelope {
  accessToken: string;
  refreshToken: string;
  /** access token 만료 시각(초 단위 UTC) */
  expiresAt: number;
}

export const accountAad = (connectorId: string): string => `connectors|${connectorId}|1|account`;
export const tokenAad = (connectorId: string): string => `connectors|${connectorId}|1|token`;
