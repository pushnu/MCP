import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { FieldCrypto } from "../core/field-crypto.js";
import { KeyStore } from "../core/key-store.js";
import type { NewNotification } from "./notification.types.js";

/**
 * 기반 작업에서는 open·resolve와 빈 refresh만 둔다.
 * 목록 조회(find), 1분마다 실행하는 refresh 내용, 스케줄러는 I-01에서 만든다.
 */
@Injectable()
export class NotificationService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** 같은 dedupeKey의 열린 알림이 있거나 잠금 중이면 만들지 않고 null. 새로 만들었으면 알림 ID(NTF_…). */
  open(n: NewNotification): string | null {
    if (!this.keys.unlocked) return null;
    return this.db.tx(() => {
      const exists = this.db.conn
        .prepare("SELECT 1 FROM notifications WHERE dedupe_key = ? AND resolved_at IS NULL")
        .get(n.dedupeKey);
      if (exists) return null;
      const uuid = randomUUID();
      this.db.conn
        .prepare(
          `INSERT INTO notifications(public_id, type, dedupe_key, payload_ciphertext, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(
          uuid,
          n.type,
          n.dedupeKey,
          this.crypto.sealJson(n.payload, `notifications|${uuid}|1|payload`),
          this.clock.now(),
        );
      return toApiId("NTF", uuid);
    });
  }

  /** 조건이 사라진 알림을 목록에서 뺀다. */
  resolve(dedupeKey: string): void {
    this.db.tx(() => {
      this.db.conn
        .prepare("UPDATE notifications SET resolved_at = ? WHERE dedupe_key = ? AND resolved_at IS NULL")
        .run(this.clock.now(), dedupeKey);
    });
  }

  /** 잠금 해제 때와 1분마다 실행한다. 내용(마감·만료·누락 재계산)은 I-01에서 채운다. */
  refresh(): void {}
}
