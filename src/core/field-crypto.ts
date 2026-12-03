import { Inject, Injectable } from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { ApiError } from "../common/api-error.js";
import { KeyStore } from "./key-store.js";

/** BLOB = 0x01 | nonce(12) | tag(16) | 암호문. AAD = "표|public_id|버전|칸" */
@Injectable()
export class FieldCrypto {
  constructor(@Inject(KeyStore) private readonly keys: KeyStore) {}

  seal(plain: Buffer | string, aad: string): Buffer {
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.keys.subkey("field-enc"), nonce);
    c.setAAD(Buffer.from(aad));
    const body = Buffer.concat([c.update(typeof plain === "string" ? Buffer.from(plain) : plain), c.final()]);
    return Buffer.concat([Buffer.from([1]), nonce, c.getAuthTag(), body]);
  }

  open(blob: Buffer, aad: string): Buffer {
    const key = this.keys.subkey("field-enc");
    try {
      if (blob.length < 29 || blob[0] !== 1) throw new Error("format");
      const d = createDecipheriv("aes-256-gcm", key, blob.subarray(1, 13), { authTagLength: 16 });
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(blob.subarray(13, 29));
      return Buffer.concat([d.update(blob.subarray(29)), d.final()]);
    } catch {
      throw new ApiError(422, "INTEGRITY_FAILED", "저장된 자료의 무결성을 확인할 수 없습니다.");
    }
  }

  sealJson(value: unknown, aad: string): Buffer {
    return this.seal(JSON.stringify(value), aad);
  }

  openJson<T>(blob: Buffer, aad: string): T {
    return JSON.parse(this.open(blob, aad).toString("utf8")) as T;
  }

  hmac(data: Buffer | string, purpose: string): Buffer {
    return createHmac("sha256", this.keys.subkey("hmac")).update(`${purpose}\n`).update(data).digest();
  }
}
