import { Inject, Injectable, Optional } from "@nestjs/common";
import { localDate } from "../calendar/time.js";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { SourceService } from "../source/source.service.js";
import { LockRegistry } from "../vault/lock-registry.js";
import { AnalysisProvider } from "./analysis-provider.js";
import {
  AnalysisResultInvalid,
  validateAnalysisResult,
  type SentBlock,
  type ValidatedAnalysis,
} from "./analysis-result.validator.js";
import { AnalysisRepository, type AnalysisErrorCode, type ClaimedAnalysis } from "./analysis.repository.js";
import { buildCandidates } from "./candidate-builder.js";
import { CandidateIngestService } from "./candidate-ingest.service.js";
import { CandidateRepository } from "./candidate.repository.js";

/** AI 응답 대기 기본값 (03 보완점의 임의 값). 제공자가 timeoutMs로 바꿀 수 있다. */
export const AI_TIMEOUT_MS = 60_000;

/**
 * 접수된 분석을 한 번에 하나씩 실행한다.
 * 앱 시작 때 남아 있던 QUEUED·PROCESSING은 startup이 FAILED(INTERRUPTED)로 바꾸고 다시 보내지 않는다.
 */
@Injectable()
export class AnalysisRunner {
  private tail: Promise<void> = Promise.resolve();

  constructor(
    @Inject(AnalysisRepository) private readonly repo: AnalysisRepository,
    @Inject(CandidateRepository) private readonly candidates: CandidateRepository,
    @Inject(CandidateIngestService) private readonly ingest: CandidateIngestService,
    @Inject(SourceService) private readonly sources: SourceService,
    @Inject(LockRegistry) private readonly locks: LockRegistry,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Optional() @Inject(AnalysisProvider) private readonly provider: AnalysisProvider | null = null,
  ) {}

  /** 줄 끝에 세운다. 실패는 분석 상태로만 남기고 여기서 던지지 않는다. */
  schedule(analysisPublicId: string): void {
    this.tail = this.tail.then(() => this.run(analysisPublicId)).catch(() => undefined);
  }

  /** 줄에 선 분석이 모두 끝나면 풀린다. */
  whenIdle(): Promise<void> {
    return this.tail;
  }

  async run(analysisPublicId: string): Promise<void> {
    const job = this.repo.claim(analysisPublicId);
    if (!job) return;
    const fail = (code: AnalysisErrorCode) => this.repo.fail(job.id, code, this.clock.now());

    const provider = this.provider;
    if (!provider) return fail("AI_PROVIDER_ERROR");
    let payload: Buffer;
    let sent: SentBlock[];
    try {
      payload = this.repo.previewPayload(job.previewPublicId);
      sent = sentBlocks(payload);
    } catch (e) {
      return fail(e instanceof ApiError && e.getStatus() === 423 ? "VAULT_LOCKED" : "INTERNAL_ERROR");
    }

    // 잠그면 취소된다. 잠그는 중이면 시작하지 않는다.
    const abort = new AbortController();
    let settled = false;
    let unregister: () => void;
    try {
      unregister = this.locks.register({
        operationId: job.publicId,
        type: "ANALYSIS",
        cancel: () => {
          if (settled) return Promise.resolve("COMPLETED_BEFORE_LOCK");
          abort.abort("LOCKED");
          return Promise.resolve("CANCELLED");
        },
      });
    } catch {
      return fail("VAULT_LOCKED");
    }

    let raw: unknown;
    let timer: NodeJS.Timeout | undefined;
    try {
      const aborted = new Promise<never>((_, reject) => {
        abort.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        timer = setTimeout(() => abort.abort("TIMEOUT"), provider.timeoutMs ?? AI_TIMEOUT_MS);
      });
      const request = { payload, timeZone: job.timeZone, today: localDate(this.clock.now(), job.timeZone) };
      raw = await Promise.race([provider.analyze(request, abort.signal), aborted]);
    } catch {
      // 제공자 오류 내용에는 본문이 담길 수 있어 남기지 않는다.
      return fail(abort.signal.reason === "LOCKED" ? "VAULT_LOCKED" : "AI_PROVIDER_ERROR");
    } finally {
      settled = true;
      clearTimeout(timer);
      unregister();
      // 시간이 지나 끊겨도 제공자가 아직 쓰고 있을 수 있어 payload를 0으로 덮지 않는다.
    }

    let validated: ValidatedAnalysis;
    try {
      validated = validateAnalysisResult(raw, sent, job.timeZone);
    } catch (e) {
      if (e instanceof AnalysisResultInvalid) return fail("AI_RESPONSE_INVALID");
      return fail("INTERNAL_ERROR");
    }

    try {
      this.complete(job, validated);
    } catch (e) {
      fail(e instanceof ApiError && e.getStatus() === 423 ? "VAULT_LOCKED" : "INTERNAL_ERROR");
    }
  }

  /** 결과·후보·상태를 한 트랜잭션으로 저장한다. 하나라도 실패하면 아무것도 남지 않는다. */
  private complete(job: ClaimedAnalysis, v: ValidatedAnalysis): void {
    const link = this.sources.calendarLink(job.sourceRowId);
    const threadSources = link.threadHmac ? this.sources.calendarSourceIdsInThread(link.threadHmac) : [];
    this.db.tx(() => {
      const now = this.clock.now();
      const built = buildCandidates(v.events, {
        linkedEvents: this.candidates.activeEventsLinkedTo(threadSources),
        eventsStartingAt: (utc) => this.candidates.activeEventsStartingAt(utc),
      });
      const ingested = this.ingest.ingest(built.items, {
        calendarSourceId: link.calendarSourceId,
        analysisRowId: job.id,
        importRowId: null,
        now,
      });

      let firstTemplate: number | null = null;
      let n = 0;
      const requirementId = () => `REQ${String(++n).padStart(3, "0")}`;
      const infoRequirements = v.infoRequirements.map((r) => ({ requirementId: requirementId(), ...r }));
      const documentRequirements = v.documentRequirements.map((r) => {
        const template = r.docType === "TEMPLATE_FORM" ? this.repo.latestTemplateByTitle(r.name) : null;
        firstTemplate ??= template;
        return {
          requirementId: requirementId(),
          name: r.name,
          docType: r.docType,
          required: r.required,
          templateId: template === null ? null : `TPL_${template}`,
          evidence: r.evidence,
        };
      });
      const stored = this.repo.complete(
        job,
        {
          summary: v.summary,
          infoRequirements,
          documentRequirements,
          candidateIds: ingested.candidateIds,
          uncertainties: [...v.uncertainties, ...built.uncertainties],
        },
        firstTemplate,
        now,
      );
      // 그 사이 다른 곳에서 끝냈으면(예: 종료 정리) 아무것도 남기지 않는다.
      if (!stored) throw new Error("analysis is no longer processing");
    });
  }
}

/** 전송한 JSON에서 블록만 꺼낸다. */
function sentBlocks(payload: Buffer): SentBlock[] {
  const parsed = JSON.parse(payload.toString("utf8")) as { blocks: SentBlock[] };
  return parsed.blocks;
}
