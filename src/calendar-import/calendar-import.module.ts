import { Module } from "@nestjs/common";
import { AnalysisModule } from "../analysis/analysis.module.js";
import { ConnectorModule } from "../connector/connector.module.js";
import { SourceModule } from "../source/source.module.js";
import { GoogleCalendarClient } from "./google-calendar.client.js";
import { GoogleImportController } from "./google-import.controller.js";
import { GoogleImportService } from "./google-import.service.js";
import { IcsImportController } from "./ics-import.controller.js";
import { IcsImportService } from "./ics-import.service.js";
import { ImportIngest } from "./import-ingest.js";
import { ImportRepository } from "./import.repository.js";
import { DnsResolver, HttpsTransport, NodeHttpsTransport, SafeFetch, SystemDnsResolver } from "./safe-fetch.js";

@Module({
  imports: [SourceModule, AnalysisModule, ConnectorModule],
  controllers: [IcsImportController, GoogleImportController],
  providers: [
    { provide: DnsResolver, useClass: SystemDnsResolver },
    { provide: HttpsTransport, useClass: NodeHttpsTransport },
    SafeFetch,
    IcsImportService,
    ImportIngest,
    ImportRepository,
    GoogleCalendarClient,
    GoogleImportService,
  ],
})
export class CalendarImportModule {}
