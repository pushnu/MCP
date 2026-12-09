import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ApiError } from "../common/api-error.js";
import { fromRowId, toApiId } from "../common/ids.js";
import { AnalysisService } from "../analysis/analysis.service.js";
import { AuditService } from "../audit/audit.service.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { NotificationService } from "../notification/notification.service.js";
import type { NewNotification } from "../notification/notification.types.js";
import type { CheckPreparationDto } from "./dto/check-preparation.dto.js";
import { withJosa } from "./korean.js";
import {
  MissingCheckService,
  missingKey,
  type AttachmentCheck,
  type InputCheck,
  type MissingCheckResult,
} from "./missing-check.service.js";
import { PreparationRepository, type PreparationScope } from "./preparation.repository.js";
import type { GroupStatus, PreparationFormResponse, PreparationGroup, PreparationResponse } from "./responses.js";
import { TemplateRepository } from "./template.repository.js";

const LACKING = new Set(["MISSING", "EXPIRED", "ISSUE_TOO_OLD"]);
const toIso = (seconds: number) => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

@Injectable()
export class PreparationService {
  constructor(
    @Inject(MissingCheckService) private readonly checker: MissingCheckService,
    @Inject(PreparationRepository) private readonly repo: PreparationRepository,
    @Inject(TemplateRepository) private readonly templates: TemplateRepository,
    @Inject(AnalysisService) private readonly analyses: AnalysisService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Db) private readonly db: Db,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** D-02 준비 상태 확인. scope를 저장하고 notify=true면 부족한 필수 항목마다 알림을 연다. */
  check(analysisId: string, dto: CheckPreparationDto): PreparationResponse {
    const analysis = this.completedAnalysis(analysisId);
    let templateRowId = analysis.templateRowId;
    if (dto.templateId !== undefined && dto.templateId !== null) {
      templateRowId = fromRowId("TPL", dto.templateId);
      if (!this.templates.find(templateRowId)) throw new ApiError(404, "NOT_FOUND", "양식을 찾을 수 없습니다.");
    }
    const scope: PreparationScope = {
      profileCategories: dto.scope.profileCategories,
      documentTypes: dto.scope.documentTypes,
    };
    const notify = dto.notify ?? true;
    const result =
      templateRowId === null
        ? null
        : this.checker.evaluate({ templateId: templateRowId, scope, today: this.checker.today() });

    const checkUuid = randomUUID();
    const now = this.clock.now();
    const created = this.db.tx(() => {
      this.repo.insertCheck({ publicId: checkUuid, analysisRowId: analysis.rowId, templateRowId, scope, notify, now });
      const opened: PreparationResponse["notifications"] = [];
      for (const n of result ? this.missingNotifications(analysisId, result) : []) {
        if (n.ready) {
          // 지금 준비된 항목의 열린 알림은 닫는다.
          this.notifications.resolve(n.notification.dedupeKey);
          continue;
        }
        if (!notify) continue;
        const id = this.notifications.open(n.notification);
        if (id !== null) {
          opened.push({
            notificationId: id,
            type: n.notification.type as "MISSING_INFO" | "MISSING_ATTACHMENT",
            title: n.notification.payload.title,
          });
        }
      }
      return opened;
    });
    return this.toResponse(toApiId("PRP", checkUuid), analysisId, analysis, result, created, now);
  }

  /**
   * MCP 도구 get_preparation_status 전용. 사용자가 이 API로 정한 가장 최근 scope와 양식만 쓴다.
   * 기록이 없거나 그 범위를 벗어나면 보관함을 읽지 않고 403 SCOPE_MISMATCH와 차단 기록을 남긴다.
   * preparation_checks를 저장하지 않고 알림도 만들지 않는다(AI가 자기 조회 범위를 바꿀 수 없게).
   */
  checkForTool(
    analysisId: string,
    requested: { profileCategories?: string[]; documentTypes?: string[] },
  ): PreparationResponse {
    const analysis = this.completedAnalysis(analysisId);
    const stored = this.repo.latestCheck(analysis.rowId);
    const scope: PreparationScope = {
      profileCategories: requested.profileCategories ?? stored?.scope.profileCategories ?? [],
      documentTypes: requested.documentTypes ?? stored?.scope.documentTypes ?? [],
    };
    const outside = (asked: string[], allowed: string[] | undefined) =>
      asked.filter((v) => !(allowed ?? []).includes(v));
    const extraCategories = outside(scope.profileCategories, stored?.scope.profileCategories);
    const extraDocTypes = outside(scope.documentTypes, stored?.scope.documentTypes);
    if (!stored || extraCategories.length > 0 || extraDocTypes.length > 0) {
      // 무엇을 막았는지 코드로만 남긴다: 범위 밖 분류(또는 문서 종류)와 그 분류에 속한 항목 코드.
      const target = !stored
        ? { targetType: "ANALYSIS", targetId: analysisId }
        : extraCategories.length > 0
          ? { targetType: "PROFILE_CATEGORY", targetId: extraCategories[0]! }
          : { targetType: "DOCUMENT_TYPE", targetId: extraDocTypes[0]! };
      this.audit.write({
        actor: "AI_TOOL",
        channel: "MCP",
        action: "TOOL_CALL",
        result: "BLOCKED",
        reasonCode: "SCOPE_MISMATCH",
        ...target,
        usedFields: this.templates.fieldCodesIn(stored ? extraCategories : scope.profileCategories),
      });
      throw new ApiError(403, "SCOPE_MISMATCH", "사용자가 허용한 조회 범위를 벗어났습니다.");
    }
    const result =
      stored.templateRowId === null
        ? null
        : this.checker.evaluate({ templateId: stored.templateRowId, scope, today: this.checker.today() });
    return this.toResponse(toApiId("PRP", stored.publicId), analysisId, analysis, result, [], this.clock.now());
  }

  private completedAnalysis(analysisId: string) {
    const analysis = this.analyses.forPreparation(analysisId);
    if (analysis.status !== "SUCCEEDED") {
      throw new ApiError(409, "ANALYSIS_NOT_COMPLETED", "분석이 아직 끝나지 않았습니다.");
    }
    return analysis;
  }

  private toResponse(
    checkId: string,
    analysisId: string,
    analysis: ReturnType<AnalysisService["forPreparation"]>,
    result: MissingCheckResult | null,
    notifications: PreparationResponse["notifications"],
    now: number,
  ): PreparationResponse {
    const templateId = result ? `TPL_${result.template.id}` : null;
    const inputs = (result?.inputs ?? []).map((i) => ({ ...i, usedInFormIds: templateId ? [templateId] : [] }));
    const attachments = result?.attachments ?? [];
    const inputInfo = group(inputs);
    const attachmentGroup = group(attachments);

    let form: PreparationFormResponse;
    if (result && templateId) {
      const draft = this.repo.latestDraft(analysis.rowId, result.template.id);
      form = {
        requirementId: analysis.documentRequirements.find((r) => r.templateId === templateId)?.requirementId ?? null,
        name: result.template.title,
        templateId,
        status: draft ? "DRAFTED" : "TO_BE_DRAFTED",
        draftId: draft ? toApiId("DRF", draft) : null,
        inputRequirementIds: inputs.map((i) => i.requirementId),
      };
    } else {
      const req = analysis.documentRequirements.find((r) => r.docType === "TEMPLATE_FORM") ?? null;
      form = {
        requirementId: req?.requirementId ?? null,
        name: req?.name ?? "작성할 양식",
        templateId: null,
        status: "NO_TEMPLATE",
        draftId: null,
        inputRequirementIds: [],
      };
    }

    const groups = [inputInfo.status, attachmentGroup.status];
    const overall: PreparationResponse["overall"] = groups.includes("NOT_READY")
      ? "NOT_READY"
      : groups.every((s) => s === "READY" || s === "NOT_REQUIRED") && form.status === "DRAFTED"
        ? "READY"
        : "PARTIALLY_READY";

    return {
      checkId,
      analysisId,
      overall,
      inputInfo,
      attachments: attachmentGroup,
      forms: [form],
      notifications,
      checkedAt: toIso(now),
    };
  }

  /** 필수 항목마다 알림 후보. 범위 밖 항목은 알리지 않는다. */
  private missingNotifications(
    analysisId: string,
    result: MissingCheckResult,
  ): { ready: boolean; notification: NewNotification }[] {
    const out: { ready: boolean; notification: NewNotification }[] = [];
    for (const i of result.inputs) {
      if (!i.required || i.status === "OUT_OF_SCOPE") continue;
      out.push({ ready: i.status === "READY", notification: infoNotification(analysisId, i) });
    }
    for (const a of result.attachments) {
      if (!a.required || a.status === "OUT_OF_SCOPE") continue;
      out.push({ ready: a.status === "READY", notification: attachmentNotification(analysisId, a) });
    }
    return out;
  }
}

/**
 * 묶음 상태: 선택 항목은 뺀다. 요구가 없으면 NOT_REQUIRED, 모두 READY면 READY,
 * 하나라도 부족하면 NOT_READY, 남은 것이 OUT_OF_SCOPE뿐이면 CHECK_NEEDED.
 */
function group<T extends { required: boolean; status: string }>(items: T[]): PreparationGroup<T> {
  const required = items.filter((i) => i.required);
  const readyCount = required.filter((i) => i.status === "READY").length;
  const missingCount = required.filter((i) => LACKING.has(i.status)).length;
  let status: GroupStatus;
  if (required.length === 0) status = "NOT_REQUIRED";
  else if (missingCount > 0) status = "NOT_READY";
  else if (readyCount === required.length) status = "READY";
  else status = "CHECK_NEEDED";
  return { status, readyCount, missingCount, items };
}

function infoNotification(analysisId: string, i: InputCheck): NewNotification {
  const expired = i.status === "EXPIRED";
  return {
    type: "MISSING_INFO",
    dedupeKey: missingKey(analysisId, i.requirementId),
    payload: {
      title: expired ? `${i.label} 정보의 유효기간이 지났습니다` : `${i.label} 정보가 보관함에 없습니다`,
      message: expired
        ? `${withJosa(i.label, "을/를")} 새 값으로 저장해 주세요.`
        : `양식에 넣을 ${withJosa(i.label, "을/를")} 개인정보에 저장해 주세요.`,
      target: { type: "PROFILE", id: i.key, analysisId },
      dueAt: null,
    },
  };
}

function attachmentNotification(analysisId: string, a: AttachmentCheck): NewNotification {
  const titles: Record<string, string> = {
    MISSING: `첨부할 ${withJosa(a.name, "이/가")} 보관함에 없습니다`,
    EXPIRED: `첨부할 ${a.name}의 유효기간이 지났습니다`,
    ISSUE_TOO_OLD: `첨부할 ${a.name}의 발급일이 오래되었거나 없습니다`,
  };
  const message =
    a.status === "ISSUE_TOO_OLD" && a.maxIssueAgeDays !== null
      ? `발급일이 ${a.maxIssueAgeDays}일 이내인 ${withJosa(a.name, "을/를")} 보관함에 등록해 주세요.`
      : `${withJosa(a.name, "을/를")} 보관함에 등록해 주세요.`;
  return {
    type: "MISSING_ATTACHMENT",
    dedupeKey: missingKey(analysisId, a.requirementId),
    payload: {
      title: titles[a.status] ?? titles.MISSING!,
      message,
      target: { type: "DOCUMENT_UPLOAD", id: a.docType, analysisId },
      dueAt: null,
    },
  };
}
