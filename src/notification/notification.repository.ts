import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import type { NewNotification, NotificationPayload, NotificationType } from "./notification.types.js";

export interface NotificationRow {
  id: number;
  publicId: string;
  type: NotificationType;
  status: "UNREAD" | "READ";
  createdAt: number;
  payloadCiphertext: Buffer;
}

const aad = (uuid: string) => `notifications|${uuid}|1|payload`;

@Injectable()
export class NotificationRepository {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  /** 해제되지 않은 알림을 id 내림차순으로. afterId가 있으면 그보다 작은 id만 */
  list(filter: { status?: string; type?: string }, afterId: number | null, limit: number): NotificationRow[] {
    const where = ["resolved_at IS NULL"];
    const params: (string | number)[] = [];
    if (filter.status) {
      where.push("status = ?");
      params.push(filter.status);
    }
    if (filter.type) {
      where.push("type = ?");
      params.push(filter.type);
    }
    if (afterId !== null) {
      where.push("id < ?");
      params.push(afterId);
    }
    return this.db.conn
      .prepare(
        `SELECT id, public_id AS publicId, type, status, created_at AS createdAt, payload_ciphertext AS payloadCiphertext
           FROM notifications WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
      )
      .all(...params, limit) as NotificationRow[];
  }

  unreadCount(): number {
    return (
      this.db.conn
        .prepare("SELECT count(*) AS n FROM notifications WHERE resolved_at IS NULL AND status = 'UNREAD'")
        .get() as { n: number }
    ).n;
  }

  payload(row: NotificationRow): NotificationPayload {
    return this.crypto.openJson<NotificationPayload>(row.payloadCiphertext, aad(row.publicId));
  }

  /** 같은 dedupe_key의 열린 알림이 있으면 false. 트랜잭션 안에서 부른다. */
  insert(uuid: string, n: NewNotification, now: number): boolean {
    const exists = this.db.conn
      .prepare("SELECT 1 FROM notifications WHERE dedupe_key = ? AND resolved_at IS NULL")
      .get(n.dedupeKey);
    if (exists) return false;
    this.db.conn
      .prepare(
        `INSERT INTO notifications(public_id, type, dedupe_key, payload_ciphertext, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(uuid, n.type, n.dedupeKey, this.crypto.sealJson(n.payload, aad(uuid)), now);
    return true;
  }

  /** 해제되지 않은 알림의 읽음 상태를 바꾼다. 이미 READ면 처음 read_at을 둔다. 없거나 해제됐으면 null */
  setStatus(
    uuid: string,
    status: "READ" | "UNREAD",
    now: number,
  ): { status: "READ" | "UNREAD"; readAt: number | null } | null {
    const row = this.db.conn
      .prepare("SELECT id FROM notifications WHERE public_id = ? AND resolved_at IS NULL")
      .get(uuid) as { id: number } | undefined;
    if (!row) return null;
    if (status === "READ") {
      this.db.conn
        .prepare("UPDATE notifications SET status = 'READ', read_at = COALESCE(read_at, ?) WHERE id = ?")
        .run(now, row.id);
    } else {
      this.db.conn.prepare("UPDATE notifications SET status = 'UNREAD', read_at = NULL WHERE id = ?").run(row.id);
    }
    const after = this.db.conn.prepare("SELECT status, read_at FROM notifications WHERE id = ?").get(row.id) as {
      status: "READ" | "UNREAD";
      read_at: number | null;
    };
    return { status: after.status, readAt: after.read_at };
  }

  resolve(dedupeKey: string, now: number): void {
    this.db.conn
      .prepare("UPDATE notifications SET resolved_at = ? WHERE dedupe_key = ? AND resolved_at IS NULL")
      .run(now, dedupeKey);
  }

  /** 한 종류의 열린 알림 dedupe_key 목록 */
  openKeys(type: NotificationType, prefix = ""): string[] {
    return (
      this.db.conn
        .prepare(
          "SELECT dedupe_key FROM notifications WHERE type = ? AND resolved_at IS NULL AND substr(dedupe_key, 1, ?) = ?",
        )
        .all(type, prefix.length, prefix) as { dedupe_key: string }[]
    ).map((r) => r.dedupe_key);
  }

  static newId(): string {
    return randomUUID();
  }
}
