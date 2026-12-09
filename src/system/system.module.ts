import { Module } from "@nestjs/common";
import { VaultModule } from "../vault/vault.module.js";
import { SystemController } from "./system.controller.js";
import { SystemRepository } from "./system.repository.js";
import { SystemService } from "./system.service.js";

@Module({
  imports: [VaultModule],
  controllers: [SystemController],
  providers: [SystemService, SystemRepository],
})
export class SystemModule {}
