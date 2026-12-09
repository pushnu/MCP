import { Module } from "@nestjs/common";
import { DocumentVaultController } from "./document-vault.controller.js";
import { DocumentVaultRepository } from "./document-vault.repository.js";
import { DocumentVaultService } from "./document-vault.service.js";

@Module({
  controllers: [DocumentVaultController],
  providers: [DocumentVaultService, DocumentVaultRepository],
  exports: [DocumentVaultService],
})
export class DocumentVaultModule {}
