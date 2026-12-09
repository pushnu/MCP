import { Module } from "@nestjs/common";
import { AutoLockService } from "./auto-lock.service.js";
import { LockRegistry } from "./lock-registry.js";
import { VaultCrypto } from "./vault-crypto.js";
import { VaultController } from "./vault.controller.js";
import { VaultRepository } from "./vault.repository.js";
import { VaultService } from "./vault.service.js";

@Module({
  controllers: [VaultController],
  providers: [VaultService, VaultRepository, VaultCrypto, AutoLockService, LockRegistry],
  exports: [VaultService, LockRegistry],
})
export class VaultModule {}
