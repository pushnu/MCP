import { Module } from "@nestjs/common";
import { ConnectorController } from "./connector.controller.js";
import { ConnectorRepository } from "./connector.repository.js";
import { ConnectorService } from "./connector.service.js";

@Module({
  controllers: [ConnectorController],
  providers: [ConnectorRepository, ConnectorService],
  exports: [ConnectorService],
})
export class ConnectorModule {}
