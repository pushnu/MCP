import { Injectable } from "@nestjs/common";
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";

/** vault_meta의 kdf_n, kdf_r, kdf_p */
export interface ScryptParams {
  n: number;
  r: number;
  p: number;
}

/** 03 보완점 "임의로 정한 값": scrypt N=2^17, r=8, p=1 */
export const DEFAULT_SCRYPT: ScryptParams = { n: 2 ** 17, r: 8, p: 1 };

const WRAPPED_VERSION = 1;
/** 0x01 | nonce(12) | tag(16) | 감싼 DEK(32). FieldCrypto와 같은 배치다. */
const WRAPPED_DEK_LENGTH = 1 + 12 + 16 + 32;
// Node 기본 maxmem(32MB)으로는 N=2^17(약 128MB)이 실패한다.
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

const dekAad = (vaultId: string): Buffer => Buffer.from(`vault_meta|${vaultId}|dek`);

/**
 * 비밀번호 → scrypt → KEK → DEK(무작위 32바이트)를 감싼다.
 * 비밀번호 자체는 암호화 키로 쓰지 않고 어디에도 저장하지 않는다.
 * vaultId는 vault_meta.public_id(UUID)다. API ID(VLT_…)가 아니다.
 */
@Injectable()
export class VaultCrypto {
  /** 비동기 scrypt로 32바이트 KEK를 만든다. 비밀번호는 NFKC로 정규화한다. */
  async deriveKek(password: string, salt: Buffer, p: ScryptParams): Promise<Buffer> {
    const normalized = Buffer.from(password.normalize("NFKC"), "utf8");
    try {
      return await new Promise<Buffer>((resolve, reject) => {
        scrypt(normalized, salt, 32, { N: p.n, r: p.r, p: p.p, maxmem: SCRYPT_MAXMEM }, (err, key) => {
          if (err) reject(err);
          else resolve(key);
        });
      });
    } finally {
      normalized.fill(0);
    }
  }

  /** AES-256-GCM으로 DEK를 감싼다. 부를 때마다 새 nonce를 쓴다. */
  wrapDek(dek: Buffer, kek: Buffer, vaultId: string): Buffer {
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", kek, nonce);
    c.setAAD(dekAad(vaultId));
    const body = Buffer.concat([c.update(dek), c.final()]);
    return Buffer.concat([Buffer.from([WRAPPED_VERSION]), nonce, c.getAuthTag(), body]);
  }

  /** 길이와 버전이 맞는지. 맞지 않으면 비밀번호와 관계없이 열 수 없다. */
  isWellFormed(blob: Buffer): boolean {
    return blob.length === WRAPPED_DEK_LENGTH && blob[0] === WRAPPED_VERSION;
  }

  /** 열 수 없으면(형식이 다르거나, 키·vaultId가 다르거나, 값이 바뀌었으면) null */
  unwrapDek(blob: Buffer, kek: Buffer, vaultId: string): Buffer | null {
    if (!this.isWellFormed(blob)) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", kek, blob.subarray(1, 13), { authTagLength: 16 });
      d.setAAD(dekAad(vaultId));
      d.setAuthTag(blob.subarray(13, 29));
      return Buffer.concat([d.update(blob.subarray(29)), d.final()]);
    } catch {
      return null;
    }
  }
}
