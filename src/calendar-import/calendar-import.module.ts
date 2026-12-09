import { Module } from "@nestjs/common";
import { AnalysisModule } from "../analysis/analysis.module.js";
import { SourceModule } from "../source/source.module.js";
import { IcsImportController } from "./ics-import.controller.js";
import { IcsImportService } from "./ics-import.service.js";
import { ImportIngest } from "./import-ingest.js";
import { ImportRepository } from "./import.repository.js";
import { DnsResolver, HttpsTransport, NodeHttpsTransport, SafeFetch, SystemDnsResolver } from "./safe-fetch.js";

@Module({
  imports: [SourceModule, AnalysisModule],
  controllers: [IcsImportController],
  providers: [
    { provide: DnsResolver, useClass: SystemDnsResolver },
    { provide: HttpsTransport, useClass: NodeHttpsTransport },
    SafeFetch,
    IcsImportService,
    ImportIngest,
    ImportRepository,
  ],
})
export class CalendarImportModule {}
