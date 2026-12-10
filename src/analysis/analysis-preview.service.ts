import { Inject, Injectable, Optional } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { ApiError } from "../common/api-error.js";
import { toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { ProfileService } from "../profile/profile.service.js";
import { SourceService } from "../source/source.service.js";
import { AnalysisPreviewRepository } from "./analysis-preview.repository.js";
import { AnalysisProvider } from "./analysis-provider.js";
import { canonicalJson } from "./canonical-json.js";
import type { CreatePreviewDto } from "./dto/create-preview.dto.js";
import { Redactor } from "./redactor.js";
import type { PreviewResponse } from "./responses.js";

/** 미리보기 유효 시간 (03 보완점의 임의 값) */
export const PREVIEW_TTL_SECONDS = 10 * 60;
/** 프롬프트를 바꾸면 올린다. 같은 본문이라도 프롬프트가 다르면 payloadHash가 달라진다. */
export const PROMPT_VERSION = "2026-12-10.2";

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

@Injectable()
export class AnalysisPreviewService {
  constructor(
    @Inject(AnalysisPreviewRepository) private readonly repo: AnalysisPreviewRepository,
    @Inject(SourceService) private readonly sources: SourceService,
    @Inject(ProfileService) private readonly profile: ProfileService,
    @Inject(Redactor) private readonly redactor: Redactor,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
    @Optional() @Inject(AnalysisProvider) private readonly provider: AnalysisProvider | null = null,
  ) {}

  /** C-03 외부 AI 전송 내용 미리보기. 이 단계에서는 아무것도 외부로 보내지 않는다. */
  create(sourceId: string, dto: CreatePreviewDto): PreviewResponse {
    const provider = this.provider;
    if (!provider) throw new ApiError(409, "AI_PROVIDER_NOT_CONFIGURED", "외부 AI 연결 설정이 필요합니다.");
    const source = this.sources.blocksForAnalysis(sourceId);

    // 보낼 블록: 고르지 않았으면 서명·수신자를 뺀 본문 전체. 순서는 언제나 원문 순서다.
    let selected: typeof source.blocks;
    if (dto.selectedBlockIds == null) {
      selected = source.blocks.filter((b) => b.role === "BODY");
    } else {
      const wanted = new Set(dto.selectedBlockIds);
      selected = source.blocks.filter((b) => wanted.has(b.blockKey));
      if (selected.length !== wanted.size)
        throw new ApiError(400, "VALIDATION_ERROR", "이 출처의 블록이 아닙니다.", { fields: ["selectedBlockIds"] });
    }
    const sent = new Set(selected.map((b) => b.blockKey));
    const left = (role: string) => source.blocks.some((b) => b.role === role && !sent.has(b.blockKey));

    const plain = selected.map((b) => ({ blockId: b.blockKey, text: b.text }));
    const { blocks, redactions } =
      dto.redact === false
        ? { blocks: plain, redactions: [] }
        : this.redactor.redact(plain, this.profile.knownValues());

    // 키 순서를 고정해 직렬화한 바이트가 C-04에서 그대로 전송된다.
    const json = canonicalJson({
      provider: provider.name,
      model: provider.model,
      promptVersion: PROMPT_VERSION,
      purposes: dto.purposes,
      blocks,
    });
    const payload = Buffer.from(json, "utf8");
    const payloadHash = `sha256:${createHash("sha256").update(payload).digest("hex")}`;
    const publicId = randomUUID();
    const expiresAt = this.clock.now() + PREVIEW_TTL_SECONDS;
    this.db.tx(() =>
      this.repo.insert({
        publicId,
        sourceRowId: source.sourceRowId,
        provider: provider.name,
        model: provider.model,
        purposes: dto.purposes,
        payload,
        payloadHash,
        expiresAt,
      }),
    );
    payload.fill(0);

    return {
      previewId: toApiId("PRV", publicId),
      provider: provider.name,
      model: provider.model,
      payload: { blocks },
      redactions,
      excluded: {
        signature: left("SIGNATURE"),
        recipients: left("RECIPIENTS"),
        attachments: source.attachmentCount > 0,
      },
      estimatedInputTokens: estimateTokens(json),
      payloadHash,
      expiresAt: toIsoSeconds(expiresAt),
    };
  }
}

/** 글자 수 기반 추정값. 한글은 글자당 1토큰 안팎, 영문은 4글자당 1토큰 안팎이라 그 사이로 2글자당 1토큰을 쓴다. */
export function estimateTokens(text: string): number {
  return Math.ceil(Array.from(text).length / 2);
}
