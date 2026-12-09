import { Module } from "@nestjs/common";
import { ProfileModule } from "../profile/profile.module.js";
import { DocumentExpiryNotifier } from "./document-expiry.notifier.js";
import { DocumentVaultController } from "./document-vault.controller.js";
import { DocumentVaultRepository } from "./document-vault.repository.js";
import { DocumentVaultService } from "./document-vault.service.js";

@Module({
  imports: [ProfileModule],
  controllers: [DocumentVaultController],
  providers: [DocumentVaultService, DocumentVaultRepository, DocumentExpiryNotifier],
  exports: [DocumentVaultService],
})
export class DocumentVaultModule {}
