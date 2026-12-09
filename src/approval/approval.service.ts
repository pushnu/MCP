import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { canonicalJson } from "../analysis/canonical-json.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import type { ResourceRef, StoredScope } from "./approval-scope.js";
import { ApprovalRepository } from "./approval.repository.js";
import type { CreateApprovalDto } from "./dto/create-approval.dto.js";
import type { DecideApprovalDto } from "./dto/decide-approval.dto.js";
import type {
  ApprovalDetailResponse,
  ApprovalResponse,
  ApprovalStatus,
  DecisionResponse,
  FrozenScope,
} from "./responses.js";
import { ScopeBuilder } from "./scope-builder.js";

/** 승인 요청의 유효 시간 (30분) */
export const APPROVAL_TTL_SECONDS = 30 * 60;

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/** scopeHash: 승인 ID와 봉투 전체를 키 순서 고정으로 직렬화한 SHA-256 */
export const scopeHashOf = (approvalId: string, stored: StoredScope): string =>
  `sha256:${createHash("sha256")
    .update(canonicalJson({ approvalId, ...stored }))
    .digest("hex")}`;

/** 승인(E-01~E-03). 신뢰 UI 전용이며 MCP 도구로 공개하지 않는다. */
@Injectable()
export class ApprovalService {
  constructor(
    @Inject(ApprovalRepository) private readonly repo: ApprovalRepository,
    @Inject(ScopeBuilder) private readonly builder: ScopeBuilder,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** E-01 승인 요청 만들기. 범위를 읽어 고정하고 PENDING으로 저장한다. */
  create(dto: CreateApprovalDto): ApprovalResponse {
    return this.db.tx(() => {
      const built = this.builder.build(dto);
      const publicId = randomUUID();
      const approvalId = toApiId("APR", publicId);
      const stored: StoredScope = { ...built.scope, purpose: dto.purpose, summary: built.summary };
      const scopeHash = scopeHashOf(approvalId, stored);
      const now = this.clock.now();
      const expiresAt = now + APPROVAL_TTL_SECONDS;
      this.repo.insert({
        publicId,
        actionType: dto.actionType,
        analysisRowId: built.analysisRowId,
        stored,
        scopeHash,
        resources: built.resources,
        createdAt: now,
        expiresAt,
      });
      this.audit.write({
        actor: "USER",
        channel: "HTTP",
        action: "APPROVAL_CREATED",
        result: "SUCCEEDED",
        approvalId,
        ...(built.audit.targetType ? { targetType: built.audit.targetType, targetId: built.audit.targetId } : {}),
        usedFields: built.audit.usedFields,
      });
      return {
        approvalId,
        status: "PENDING",
        actionType: dto.actionType,
        purpose: dto.purpose,
        summary: built.summary,
        scopeHash,
        expiresAt: toIsoSeconds(expiresAt),
        createdAt: toIsoSeconds(now),
      };
    });
  }

  /** E-02 승인 상세 조회. 만료는 보여줄 때만 계산하고 DB를 바꾸지 않는다. */
  get(approvalId: string): ApprovalDetailResponse {
    const a = this.repo.find(fromApiId("APR", approvalId));
    if (!a) throw new ApiError(404, "NOT_FOUND", "승인 요청을 찾을 수 없습니다.");
    return {
      approvalId: toApiId("APR", a.publicId),
      actionType: a.actionType as ApprovalDetailResponse["actionType"],
      status: effectiveStatus(a.status, a.expiresAt, this.clock.now()),
      purpose: a.stored.purpose,
      summary: a.stored.summary,
      frozenScope: frozenScope(a.actionType, this.repo.resources(a.id)),
      scopeHash: a.scopeHash,
      decidedAt: a.decidedAt === null ? null : toIsoSeconds(a.decidedAt),
      expiresAt: toIsoSeconds(a.expiresAt),
      executions: this.repo.operations(a.id).map((o) => ({
        operationId: o.operationId,
        result: o.status,
        executedAt: toIsoSeconds(o.finishedAt ?? o.startedAt),
      })),
      invalidatedReason: a.invalidatedReason,
    };
  }

  /**
   * E-03 승인·거절 결정. 승인할 때 고정한 자료의 버전을 다시 비교하고, 다르면 INVALIDATED로 남긴 뒤 409.
   * 거절 사유는 암호화해 저장하고 감사 기록에는 넣지 않는다.
   */
  decide(approvalId: string, dto: DecideApprovalDto): DecisionResponse {
    const uuid = fromApiId("APR", approvalId);
    let outcome: DecisionResponse | "SCOPE_CHANGED";
    try {
      outcome = this.db.tx(() => {
        const a = this.repo.find(uuid);
        if (!a) throw new ApiError(404, "NOT_FOUND", "승인 요청을 찾을 수 없습니다.");
        const now = this.clock.now();
        if (effectiveStatus(a.status, a.expiresAt, now) === "EXPIRED") {
          throw new ApiError(409, "APPROVAL_EXPIRED", "승인 요청이 만료되었습니다. 다시 요청해 주세요.");
        }
        if (a.status === "INVALIDATED" || dto.scopeHash !== a.scopeHash) throw scopeChanged();
        if (a.status !== "PENDING") throw notPending();

        if (dto.decision === "APPROVE") {
          const changed = this.repo.resources(a.id).some((r) => this.builder.currentRevision(r) !== r.revision);
          if (changed) {
            // 상태 변경은 남아야 하므로 예외는 트랜잭션 밖에서 던진다.
            this.repo.invalidate(a.id, "SCOPE_CHANGED");
            return "SCOPE_CHANGED";
          }
        }
        const status = dto.decision === "APPROVE" ? "APPROVED" : "REJECTED";
        const expiresAt = status === "APPROVED" ? now + APPROVAL_TTL_SECONDS : a.expiresAt;
        const reason = status === "REJECTED" && dto.reason ? dto.reason : null;
        if (!this.repo.decide({ id: a.id, publicId: a.publicId, status, decidedAt: now, expiresAt, reason })) {
          throw notPending();
        }
        this.audit.write({
          actor: "USER",
          channel: "HTTP",
          action: "APPROVAL_DECIDED",
          result: "SUCCEEDED",
          approvalId: toApiId("APR", a.publicId),
          targetType: "DECISION",
          targetId: dto.decision,
        });
        return {
          approvalId: toApiId("APR", a.publicId),
          status,
          decidedAt: toIsoSeconds(now),
          expiresAt: status === "APPROVED" ? toIsoSeconds(expiresAt) : null,
        };
      });
    } catch (e) {
      this.recordBlocked(uuid, e);
      throw e;
    }
    if (outcome === "SCOPE_CHANGED") {
      this.recordBlocked(uuid, scopeChanged());
      throw scopeChanged();
    }
    return outcome;
  }

  /** 막힌 결정(409)을 감사 기록에 남긴다. 결정 트랜잭션이 끝난 뒤 따로 쓴다. */
  private recordBlocked(uuid: string, e: unknown): void {
    if (!(e instanceof ApiError) || e.getStatus() !== 409) return;
    const body = e.getResponse() as { error?: { code?: string } };
    this.audit.write({
      actor: "USER",
      channel: "HTTP",
      action: "APPROVAL_DECIDED",
      result: "BLOCKED",
      reasonCode: body.error?.code ?? "CONFLICT",
      approvalId: toApiId("APR", uuid),
    });
  }
}

const scopeChanged = () =>
  new ApiError(409, "SCOPE_CHANGED", "승인 화면을 연 뒤 자료가 바뀌었습니다. 다시 확인해 주세요.");
const notPending = () => new ApiError(409, "APPROVAL_NOT_PENDING", "이미 결정된 승인 요청입니다.");

/** PENDING·APPROVED인데 만료 시각이 지났으면 EXPIRED로 보여준다. */
export function effectiveStatus(status: string, expiresAt: number, now: number): ApprovalStatus {
  if ((status === "PENDING" || status === "APPROVED") && expiresAt <= now) return "EXPIRED";
  return status as ApprovalStatus;
}

/** approval_resources → 화면에 보여줄 고정 범위 */
function frozenScope(actionType: string, resources: ResourceRef[]): FrozenScope {
  const of = (type: ResourceRef["type"]) => resources.filter((r) => r.type === type);
  if (actionType === "DOCUMENT_DRAFT") {
    const template = of("TEMPLATE")[0];
    const documents = of("DOCUMENT").map((r) => ({ documentId: r.id, version: r.revision }));
    return {
      profileFields: of("PROFILE_FIELD").map((r) => ({ profileFieldId: r.id, revision: r.revision })),
      templateId: template?.id ?? null,
      templateVersion: template?.revision ?? null,
      ...(documents.length > 0 ? { documents } : {}),
    };
  }
  const candidates = of("CANDIDATE").map((r) => ({ candidateId: r.id, revision: r.revision }));
  if (actionType === "CALENDAR_CREATE") return { candidates };
  const event = of("EVENT")[0]!;
  const candidate = candidates[0];
  return {
    eventId: event.id,
    eventRevision: event.revision,
    ...(candidate ? { candidateId: candidate.candidateId, candidateRevision: candidate.revision } : {}),
  };
}
