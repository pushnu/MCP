import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { accountAad, tokenAad, type AccountEnvelope, type TokenEnvelope } from "./envelopes.js";

export type ConnectorStatus = "NOT_CONNECTED" | "CONNECTING" | "CONNECTED" | "EXPIRED" | "ERROR";

export interface ConnectorRow {
  connectorId: string;
  status: ConnectorStatus;
  grantedScopes: string[];
  /** 계정 암호문이 있는지. 여는 것은 account()가 한다. */
  hasAccount: boolean;
  connectedAt: number | null;
  lastUsedAt: number | null;
}

/** connectors 표. SQL과 암호화 변환만 맡는다. */
@Injectable()
export class ConnectorRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** 모든 커넥터(지금은 google 하나). 암호문은 열지 않는다. */
  all(): ConnectorRow[] {
    const rows = this.db.conn
      .prepare(
        `SELECT connector_id, status, granted_scopes, account_ciphertext IS NOT NULL AS has_account,
                connected_at, last_used_at FROM connectors ORDER BY connector_id`,
      )
      .all() as {
      connector_id: string;
      status: ConnectorStatus;
      granted_scopes: string;
      has_account: number;
      connected_at: number | null;
      last_used_at: number | null;
    }[];
    return rows.map((r) => ({
      connectorId: r.connector_id,
      status: r.status,
      grantedScopes: JSON.parse(r.granted_scopes) as string[],
      hasAccount: r.has_account === 1,
      connectedAt: r.connected_at,
      lastUsedAt: r.last_used_at,
    }));
  }

  /** 연결한 계정. 없으면 null, 열리지 않으면 422(FieldCrypto). 보관함이 풀려 있을 때만 부른다. */
  account(connectorId: string): AccountEnvelope | null {
    const r = this.db.conn
      .prepare("SELECT account_ciphertext FROM connectors WHERE connector_id = ?")
      .get(connectorId) as { account_ciphertext: Buffer | null } | undefined;
    if (!r?.account_ciphertext) return null;
    return this.crypto.openJson<AccountEnvelope>(r.account_ciphertext, accountAad(connectorId));
  }

  /** 상태만 바꾼다. */
  setStatus(connectorId: string, status: ConnectorStatus): void {
    this.db.conn.prepare("UPDATE connectors SET status = ? WHERE connector_id = ?").run(status, connectorId);
  }

  /** 대기(CONNECTING)일 때만 상태를 바꾼다. 바꿨으면 true */
  revertConnecting(connectorId: string, status: ConnectorStatus): boolean {
    return (
      this.db.conn
        .prepare("UPDATE connectors SET status = ? WHERE connector_id = ? AND status = 'CONNECTING'")
        .run(status, connectorId).changes === 1
    );
  }

  /** 토큰 암호문이 있는지(열지 않는다) */
  hasToken(connectorId: string): boolean {
    const r = this.db.conn
      .prepare("SELECT token_ciphertext IS NOT NULL AS has FROM connectors WHERE connector_id = ?")
      .get(connectorId) as { has: number } | undefined;
    return r?.has === 1;
  }

  /** 커넥터 하나(암호문은 열지 않는다) */
  find(connectorId: string): ConnectorRow | null {
    return this.all().find((c) => c.connectorId === connectorId) ?? null;
  }

  /** 연결을 저장한다(CONNECTED). 토큰·계정은 암호화한다. 보관함이 풀려 있을 때 Db.tx 안에서 부른다. */
  saveConnection(c: {
    connectorId: string;
    token: TokenEnvelope;
    account: AccountEnvelope;
    grantedScopes: string[];
    now: number;
  }): void {
    this.db.conn
      .prepare(
        `UPDATE connectors SET status = 'CONNECTED', granted_scopes = ?, account_ciphertext = ?, token_ciphertext = ?,
                connected_at = ? WHERE connector_id = ?`,
      )
      .run(
        JSON.stringify(c.grantedScopes),
        this.crypto.sealJson(c.account, accountAad(c.connectorId)),
        this.crypto.sealJson(c.token, tokenAad(c.connectorId)),
        c.now,
        c.connectorId,
      );
  }

  /** 저장된 토큰. 없으면 null, 열리지 않으면 422(FieldCrypto). 보관함이 풀려 있을 때만 부른다. */
  token(connectorId: string): TokenEnvelope | null {
    const r = this.db.conn
      .prepare("SELECT token_ciphertext FROM connectors WHERE connector_id = ?")
      .get(connectorId) as { token_ciphertext: Buffer | null } | undefined;
    if (!r?.token_ciphertext) return null;
    return this.crypto.openJson<TokenEnvelope>(r.token_ciphertext, tokenAad(connectorId));
  }

  /** 갱신한 토큰을 저장한다. 그사이 연결이 끊겨 토큰이 없으면 저장하지 않고 false */
  saveToken(connectorId: string, token: TokenEnvelope): boolean {
    return (
      this.db.conn
        .prepare("UPDATE connectors SET token_ciphertext = ? WHERE connector_id = ? AND token_ciphertext IS NOT NULL")
        .run(this.crypto.sealJson(token, tokenAad(connectorId)), connectorId).changes === 1
    );
  }

  /** 연결을 지운다(NOT_CONNECTED). 토큰·계정·권한·연결 시각을 비운다. */
  clearConnection(connectorId: string): void {
    this.db.conn
      .prepare(
        `UPDATE connectors SET status = 'NOT_CONNECTED', granted_scopes = '[]', account_ciphertext = NULL,
                token_ciphertext = NULL, connected_at = NULL WHERE connector_id = ?`,
      )
      .run(connectorId);
  }

  /** 마지막 사용 시각 */
  touch(connectorId: string, now: number): void {
    this.db.conn.prepare("UPDATE connectors SET last_used_at = ? WHERE connector_id = ?").run(now, connectorId);
  }
}
