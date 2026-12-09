import { Inject, Injectable } from "@nestjs/common";
import { CandidateIngestService, type ImportedItem } from "../analysis/candidate-ingest.service.js";
import { toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { SourceService } from "../source/source.service.js";
import type { ImportEvent } from "./ics-parser.js";
import { ImportRepository } from "./import.repository.js";
import type { ImportResponse } from "./responses.js";

const toIso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/** 수집한 일정을 후보로 바꿔 한 트랜잭션에 저장한다(G-01·G-02 공통). */
@Injectable()
export class ImportIngest {
  constructor(
    @Inject(SourceService) private readonly sources: SourceService,
    @Inject(CandidateIngestService) private readonly candidates: CandidateIngestService,
    @Inject(ImportRepository) private readonly imports: ImportRepository,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  save(input: {
    origin: ImportResponse["origin"];
    sourceType: "ICS" | "GOOGLE_CALENDAR";
    sourceKey: string;
    title: string;
    calendarUrl: string | null;
    events: ImportEvent[];
    errors: { uid: string; reason: string }[];
  }): ImportResponse {
    const now = this.clock.now();
    const items = input.events.map(toImportedItem);
    return this.db.tx(() => {
      const source = this.sources.ensureCalendarSource({
        sourceType: input.sourceType,
        sourceKey: input.sourceKey,
        title: input.title,
        calendarUrl: input.calendarUrl,
      });
      const row = this.imports.insert(source.sourceRowId, input.origin, now);
      const r = this.candidates.ingestImported(items, {
        calendarSourceId: source.calendarSourceId,
        analysisRowId: null,
        importRowId: row.id,
        now,
      });
      this.imports.saveResult(row.id, {
        totalEvents: items.length,
        createdCandidates: r.created,
        updatedCandidates: r.updated,
        skippedDuplicates: r.skipped,
        cancelledEvents: r.cancelled,
        errorCount: input.errors.length,
      });
      return {
        importId: toApiId("IMP", row.publicId),
        origin: input.origin,
        sourceId: source.sourceId,
        totalEvents: items.length,
        createdCandidates: r.created,
        updatedCandidates: r.updated,
        skippedDuplicates: r.skipped,
        cancelledEvents: r.cancelled,
        candidateIds: r.candidateIds,
        errors: input.errors,
        createdAt: toIso(now),
      };
    });
  }
}

function toImportedItem(e: ImportEvent): ImportedItem {
  return {
    itemKey: e.itemKey,
    cancelled: e.cancelled,
    order: e.order,
    kind: e.kind,
    envelope: {
      title: e.title,
      location: e.location,
      description: e.description,
      evidence: [],
      externalUid: e.uid,
      excludeReason: null,
    },
    ...e.time,
    unclearTime: e.unclearTime,
    confirmationReasons: e.unclearTime === null ? [] : ["TIMEZONE_UNCLEAR"],
  };
}
