import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { canonicalJson } from "../analysis/canonical-json.js";
import { AuditService } from "../audit/audit.service.js";
import { toApiId } from "../common/ids.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import type { StoredScope } from "./approval-scope.js";
import { ApprovalRepository } from "./approval.repository.js";
import type { CreateApprovalDto } from "./dto/create-approval.dto.js";
import type { ApprovalResponse } from "./responses.js";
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
}
