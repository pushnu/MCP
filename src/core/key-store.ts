import { Injectable } from "@nestjs/common";
import { hkdfSync } from "node:crypto";
import { ApiError } from "../common/api-error.js";

/** 잠금 해제 동안에만 메모리에 키를 둔다. */
@Injectable()
export class KeyStore {
  private dek: Buffer | null = null;

  get unlocked(): boolean {
    return this.dek !== null;
  }

  open(dek: Buffer): void {
    this.close();
    this.dek = Buffer.from(dek);
  }

  close(): void {
    this.dek?.fill(0);
    this.dek = null;
  }

  assertUnlocked(): void {
    if (!this.dek) throw new ApiError(423, "VAULT_LOCKED", "보관함 잠금을 해제해 주세요.");
  }

  subkey(purpose: "field-enc" | "hmac"): Buffer {
    this.assertUnlocked();
    return Buffer.from(hkdfSync("sha256", this.dek!, Buffer.alloc(0), `roby/v1/${purpose}`, 32));
  }
}
