import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { AutoLockService } from "./auto-lock.service.js";
import { LockRegistry } from "./lock-registry.js";
import { VaultCrypto } from "./vault-crypto.js";
import { VaultController } from "./vault.controller.js";
import { VaultActivityInterceptor } from "./vault-activity.interceptor.js";
import { VaultRepository } from "./vault.repository.js";
import { VaultService } from "./vault.service.js";

@Module({
  controllers: [VaultController],
  providers: [
    VaultService,
    VaultRepository,
    VaultCrypto,
    AutoLockService,
    LockRegistry,
    { provide: APP_INTERCEPTOR, useClass: VaultActivityInterceptor },
  ],
  exports: [VaultService, LockRegistry],
})
export class VaultModule {}
