import { Inject, Injectable } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { KeyStore } from "../core/key-store.js";
import { AutoLockService } from "./auto-lock.service.js";
import type { SetupVaultResponse } from "./responses.js";
import { DEFAULT_SCRYPT, VaultCrypto } from "./vault-crypto.js";
import { VaultRepository } from "./vault.repository.js";

/** 설정 직후의 자동 잠금 시간(분). A-03의 autoLockMinutes 기본값과 같다. */
const DEFAULT_AUTO_LOCK_MINUTES = 30;
const RECOVERY_MESSAGE = "복구 수단을 설정해야 PC 교체 시 자료를 복원할 수 있습니다.";

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

const alreadyInitialized = (): ApiError =>
  new ApiError(409, "VAULT_ALREADY_INITIALIZED", "이미 보관함이 설정되어 있습니다.");

@Injectable()
export class VaultService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(VaultRepository) private readonly repo: VaultRepository,
    @Inject(VaultCrypto) private readonly crypto: VaultCrypto,
    @Inject(AutoLockService) private readonly autoLock: AutoLockService,
  ) {}

  /** A-02 보관함 최초 설정 */
  async setup(password: string, passwordConfirm: string): Promise<SetupVaultResponse> {
    if (this.repo.exists()) throw alreadyInitialized();
    // 오류에는 항목 이름만 담는다. 비밀번호 값은 넣지 않는다.
    if (password.normalize("NFKC") !== passwordConfirm.normalize("NFKC"))
      throw new ApiError(400, "VALIDATION_ERROR", "요청 값을 확인해 주세요.", { fields: ["passwordConfirm"] });

    const publicId = randomUUID();
    const vaultId = toApiId("VLT", publicId);
    const salt = randomBytes(16);
    const dek = randomBytes(32);
    let kek: Buffer | null = null;
    try {
      // 트랜잭션 밖에서 기다린다. 그 사이에 다른 요청이 먼저 저장하면 아래 insert가 false를 돌려준다.
      kek = await this.crypto.deriveKek(password, salt, DEFAULT_SCRYPT);
      const wrappedDek = this.crypto.wrapDek(dek, kek, publicId);
      const createdAt = this.clock.now();

      this.db.tx(() => {
        if (!this.repo.insert({ publicId, salt, kdf: DEFAULT_SCRYPT, wrappedDek, createdAt }))
          throw alreadyInitialized();
        this.audit.write({
          actor: "USER",
          channel: "HTTP",
          action: "VAULT_SETUP",
          result: "SUCCEEDED",
          targetType: "VAULT",
          targetId: vaultId,
        });
      });

      // 커밋한 뒤에만 키를 메모리에 올리고 자동 잠금을 예약한다.
      this.keys.open(dek);
      this.autoLock.schedule(DEFAULT_AUTO_LOCK_MINUTES);

      return {
        vaultId,
        status: "UNLOCKED",
        recovery: { configured: false, message: RECOVERY_MESSAGE },
        createdAt: toIsoSeconds(createdAt),
      };
    } finally {
      // KeyStore는 사본을 가진다. 여기서 쓴 키 버퍼는 지운다.
      kek?.fill(0);
      dek.fill(0);
    }
  }
}
