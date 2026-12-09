import type { ConnectorStatus } from "./connector.repository.js";

export interface ConnectorItemResponse {
  connectorId: string;
  status: ConnectorStatus;
  accountEmail: string | null;
  grantedScopes: string[];
  features: { gmailRead: boolean; calendarRead: boolean };
  connectedAt: string | null;
  lastUsedAt: string | null;
}

export interface ConnectorListResponse {
  items: ConnectorItemResponse[];
}

export interface ConnectResponse {
  connectorId: string;
  status: "CONNECTING";
  authUrl: string;
  state: string;
  requestedScopes: string[];
  expiresIn: number;
}

export interface DisconnectResponse {
  connectorId: string;
  status: "NOT_CONNECTED";
  tokenRevoked: boolean;
  disconnectedAt: string;
}
