import { Inject, Injectable } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AnalysisProvider } from "../analysis/analysis-provider.js";
import { Clock } from "../core/clock.js";
import { KeyStore } from "../core/key-store.js";
import { VaultService } from "../vault/vault.service.js";
import type { StatusResponse } from "./responses.js";
import { SystemRepository } from "./system.repository.js";

/** src/system(빌드 뒤에는 dist/system)에서 두 단계 위의 package.json 버전 */
function readAppVersion(): string {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "package.json"), "utf8")) as {
    version: string;
  };
  return pkg.version;
}

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

@Injectable()
export class SystemService {
  private readonly appVersion = readAppVersion();

  constructor(
    @Inject(SystemRepository) private readonly repo: SystemRepository,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(VaultService) private readonly vault: VaultService,
  ) {}

  getStatus(): StatusResponse {
    const initialized = this.repo.vaultInitialized();
    const vaultStatus = !initialized ? "UNINITIALIZED" : this.keys.unlocked ? "UNLOCKED" : "LOCKED";
    return {
      appVersion: this.appVersion,
      // NestJS가 응답하는 시점에는 시작과 마이그레이션이 끝나 있다. 그 밖의 상태는 Electron Main이 전한다.
      backend: { status: "READY", message: null },
      // 민감한 칸만 AES-256-GCM으로 암호화한다는 뜻의 상수다. DB 파일 전체 암호화가 아니다.
      db: { status: "READY", schemaVersion: this.repo.schemaVersion(), encrypted: true },
      vault: {
        initialized,
        status: vaultStatus,
        // 잠겨 있거나 자동 잠금 예약이 없으면 null
        autoLockAt: this.vault.autoLockAt(),
      },
      connectors: { google: this.repo.googleStatus() },
      ai: { configured: this.aiConfigured() },
      serverTime: toIsoSeconds(this.clock.now()),
    };
  }

  /** AnalysisProvider 구현이 어느 모듈에든 등록되어 있으면 true */
  private aiConfigured(): boolean {
    try {
      this.moduleRef.get(AnalysisProvider, { strict: false });
      return true;
    } catch {
      return false;
    }
  }
}
