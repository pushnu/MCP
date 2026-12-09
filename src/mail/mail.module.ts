import { Module } from "@nestjs/common";
import { ConnectorModule } from "../connector/connector.module.js";
import { SourceModule } from "../source/source.module.js";
import { GmailClient } from "./gmail.client.js";
import { MailController } from "./mail.controller.js";
import { MailService } from "./mail.service.js";

@Module({
  imports: [ConnectorModule, SourceModule],
  controllers: [MailController],
  providers: [MailService, GmailClient],
})
export class MailModule {}
