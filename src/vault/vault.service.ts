import { BeforeApplicationShutdown, Inject, Injectable, Logger } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { KeyStore } from "../core/key-store.js";
import { NotificationService } from "../notification/notification.service.js";
import { AutoLockService } from "./auto-lock.service.js";
import { LockRegistry } from "./lock-registry.js";
import type { LockVaultResponse, SetupVaultResponse, UnlockVaultResponse } from "./responses.js";
import { DEFAULT_SCRYPT, VaultCrypto } from "./vault-crypto.js";
import { VaultRepository } from "./vault.repository.js";

/** 설정 직후의 자동 잠금 시간(분). A-03의 autoLockMinutes 기본값과 같다. */
const SETUP_AUTO_LOCK_MINUTES = 30;
const RECOVERY_MESSAGE = "복구 수단을 설정해야 PC 교체 시 자료를 복원할 수 있습니다.";
/** 03 보완점 "임의로 정한 값": 5회째 실패부터 30초, 이후 두 배씩, 최대 15분 */
const FREE_ATTEMPTS = 4;
const FIRST_BLOCK_SECONDS = 30;
const MAX_BLOCK_SECONDS = 15 * 60;

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/** 실패 횟수가 failedAttempts가 됐을 때 막는 시간(초). 막지 않으면 0 */
export function blockSeconds(failedAttempts: number): number {
  if (failedAttempts <= FREE_ATTEMPTS) return 0;
  const doublings = failedAttempts - FREE_ATTEMPTS - 1;
  // 2^5 * 30초가 이미 15분을 넘으므로 지수를 줄여 큰 수 계산을 피한다.
  return Math.min(FIRST_BLOCK_SECONDS * 2 ** Math.min(doublings, 10), MAX_BLOCK_SECONDS);
}

const alreadyInitialized = (): ApiError =>
  new ApiError(409, "VAULT_ALREADY_INITIALIZED", "이미 보관함이 설정되어 있습니다.");

@Injectable()
export class VaultService implements BeforeApplicationShutdown {
  private readonly logger = new Logger("Vault");
  /** 설정·해제 요청을 하나씩 처리한다. 동시 요청으로 실패 횟수를 우회하지 못하게 한다. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(VaultRepository) private readonly repo: VaultRepository,
    @Inject(VaultCrypto) private readonly crypto: VaultCrypto,
    @Inject(AutoLockService) private readonly autoLock: AutoLockService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(LockRegistry) private readonly registry: LockRegistry,
  ) {
    // 자동 잠금도 A-04와 같은 잠금 처리를 거친다.
    this.autoLock.onExpire(() => this.serialize(() => this.doLock("AUTO")));
  }

  /** A-01이 보여 주는 자동 잠금 예정 시각. 잠겨 있거나 예약이 없으면 null */
  autoLockAt(): string | null {
    const due = this.autoLock.dueAt;
    return this.keys.unlocked && due !== null ? toIsoSeconds(due) : null;
  }

  /** A-02 보관함 최초 설정 */
  setup(password: string, passwordConfirm: string): Promise<SetupVaultResponse> {
    return this.serialize(() => this.doSetup(password, passwordConfirm));
  }

  /** A-03 보관함 잠금 해제 */
  unlock(password: string, autoLockMinutes: number): Promise<UnlockVaultResponse> {
    return this.serialize(() => this.doUnlock(password, autoLockMinutes));
  }

  /** A-04 보관함 잠금 */
  lock(): Promise<LockVaultResponse> {
    return this.serialize(() => this.doLock("USER"));
  }

  /** 종료 때도 같은 잠금 처리를 한다(01 공통 설계 4장). DB는 이 뒤에 닫힌다. */
  async beforeApplicationShutdown(): Promise<void> {
    try {
      await this.serialize(() => this.doLock("SHUTDOWN"));
    } catch (e) {
      this.logger.error(`shutdown lock failed: ${e instanceof Error ? e.name : "UnknownError"}`);
    }
  }

  private async doSetup(password: string, passwordConfirm: string): Promise<SetupVaultResponse> {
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
      // 트랜잭션 밖에서 기다린다. 다른 경로로 먼저 저장되면 아래 insert가 false를 돌려준다.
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
      this.autoLock.schedule(SETUP_AUTO_LOCK_MINUTES);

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

  private async doUnlock(password: string, autoLockMinutes: number): Promise<UnlockVaultResponse> {
    const meta = this.repo.find();
    if (!meta) throw new ApiError(409, "VAULT_NOT_INITIALIZED", "보관함이 아직 설정되지 않았습니다.");
    const now = this.clock.now();
    if (meta.lockedUntil !== null && meta.lockedUntil > now)
      throw new ApiError(429, "TOO_MANY_ATTEMPTS", "비밀번호를 여러 번 틀렸습니다. 잠시 후 다시 시도해 주세요.");
    // 형식이 깨진 값은 비밀번호로 열 수 없으므로 실패 횟수에 넣지 않는다.
    if (!this.crypto.isWellFormed(meta.wrappedDek))
      throw new ApiError(422, "INTEGRITY_FAILED", "저장된 자료의 무결성을 확인할 수 없습니다.");

    // 키를 파생하기 전에 실패로 먼저 기록한다. 도중에 앱이 꺼져도 시도 횟수가 남는다.
    const attempts = meta.failedAttempts + 1;
    const block = blockSeconds(attempts);
    this.db.tx(() => this.repo.setAttempts(attempts, block > 0 ? now + block : null));

    const kek = await this.crypto.deriveKek(password, meta.salt, meta.kdf);
    let dek: Buffer | null = null;
    try {
      dek = this.crypto.unwrapDek(meta.wrappedDek, kek, meta.publicId);
      // GCM은 틀린 비밀번호와 변조를 구분하지 못하므로 둘 다 401이다.
      if (!dek) throw new ApiError(401, "WRONG_PASSWORD", "비밀번호가 올바르지 않습니다.");

      this.db.tx(() => this.repo.setAttempts(0, null));
      this.keys.open(dek);
      const unlockedAt = this.clock.now();
      const autoLockAt = this.autoLock.schedule(autoLockMinutes);
      this.refreshNotifications();
      return {
        status: "UNLOCKED",
        unlockedAt: toIsoSeconds(unlockedAt),
        autoLockAt: toIsoSeconds(Math.floor(autoLockAt.getTime() / 1000)),
      };
    } finally {
      kek.fill(0);
      dek?.fill(0);
    }
  }

  private async doLock(by: "USER" | "AUTO" | "SHUTDOWN"): Promise<LockVaultResponse> {
    // 이미 잠겨 있으면 진행 중 작업도 없다. 빈 배열로 끝낸다.
    if (!this.keys.unlocked) {
      this.autoLock.cancel();
      return { status: "LOCKED", lockedAt: toIsoSeconds(this.clock.now()), interruptedOperations: [] };
    }
    // 잠그는 동안 새 작업은 LockRegistry가 423으로 막는다.
    const interruptedOperations = await this.registry.interruptAll();
    this.keys.close();
    this.autoLock.cancel();
    const lockedAt = this.clock.now();
    const vault = this.repo.find();
    this.audit.write({
      actor: by === "USER" ? "USER" : "SYSTEM",
      channel: by === "USER" ? "HTTP" : "INTERNAL",
      action: "VAULT_LOCKED",
      result: "SUCCEEDED",
      targetType: "VAULT",
      ...(vault ? { targetId: toApiId("VLT", vault.publicId) } : {}),
    });
    return { status: "LOCKED", lockedAt: toIsoSeconds(lockedAt), interruptedOperations };
  }

  /** 열린 뒤 알림을 한 번 다시 계산한다. 실패해도 잠금 해제는 성공으로 둔다. */
  private refreshNotifications(): void {
    try {
      this.notifications.refresh();
    } catch (e) {
      // 예외 메시지에는 개인정보가 섞일 수 있어 이름만 남긴다.
      this.logger.error(`notification refresh failed: ${e instanceof Error ? e.name : "UnknownError"}`);
    }
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
