import { Inject, Injectable } from "@nestjs/common";
import { Db } from "../core/db.js";
import type { ScryptParams } from "./vault-crypto.js";

export interface NewVaultMeta {
  /** vault_meta.public_id (UUID) */
  publicId: string;
  salt: Buffer;
  kdf: ScryptParams;
  wrappedDek: Buffer;
  /** 초 단위 UTC */
  createdAt: number;
}

@Injectable()
export class VaultRepository {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** vault_meta 행이 있으면 최초 설정이 끝난 것이다. */
  exists(): boolean {
    return this.db.conn.prepare("SELECT 1 FROM vault_meta WHERE id = 1").get() !== undefined;
  }

  /** id=1 기본키가 한 행만 허용한다. 이미 있으면 false를 돌려준다. */
  insert(meta: NewVaultMeta): boolean {
    try {
      this.db.conn
        .prepare(
          `INSERT INTO vault_meta(id, public_id, kdf_salt, kdf_n, kdf_r, kdf_p, wrapped_dek, created_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(meta.publicId, meta.salt, meta.kdf.n, meta.kdf.r, meta.kdf.p, meta.wrappedDek, meta.createdAt);
      return true;
    } catch (e) {
      if (e instanceof Error && (e as { code?: unknown }).code === "SQLITE_CONSTRAINT_PRIMARYKEY") return false;
      throw e;
    }
  }
}
