import { Module } from "@nestjs/common";
import { SourceController } from "./source.controller.js";
import { SourceRepository } from "./source.repository.js";
import { SourceService } from "./source.service.js";

@Module({
  controllers: [SourceController],
  providers: [SourceService, SourceRepository],
  exports: [SourceService],
})
export class SourceModule {}
