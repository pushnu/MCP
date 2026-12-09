import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AnalysisService } from "../analysis/analysis.service.js";
import type { DocumentDraftScope } from "../approval/approval-scope.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiError } from "../common/api-error.js";
import { fromApiId, toApiId } from "../common/ids.js";
import { localDate } from "../calendar/time.js";
import { Clock } from "../core/clock.js";
import { Db } from "../core/db.js";
import { ExecutionService, type ExecutionOutcome } from "../core/execution.service.js";
import { DocumentVaultService } from "../document-vault/document-vault.service.js";
import { ProfileService } from "../profile/profile.service.js";
import { DocxRenderer } from "./docx-renderer.js";
import type { ExportDraftDto } from "./dto/export-draft.dto.js";
import { DraftRepository, type DraftInputEnvelope, type DraftRow } from "./draft.repository.js";
import { MissingCheckService } from "./missing-check.service.js";
import { PreparationRepository, type PreparationScope } from "./preparation.repository.js";
import type {
  CreateDraftResponse,
  DraftEmptyField,
  DraftFilledField,
  DraftMissingItem,
  DraftResponse,
} from "./responses.js";
import { TemplateService } from "./template.service.js";

const toIsoSeconds = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

const staleApproval = () =>
  new ApiError(409, "STALE_APPROVAL", "승인 이후 개인정보 또는 양식이 바뀌었습니다. 다시 승인해 주세요.");

/** 서류 초안(D-03). HTTP와 MCP 도구 execute_document_draft가 함께 쓴다. */
@Injectable()
export class DraftService {
  constructor(
    @Inject(ExecutionService) private readonly execution: ExecutionService,
    @Inject(TemplateService) private readonly templates: TemplateService,
    @Inject(ProfileService) private readonly profile: ProfileService,
    @Inject(DocumentVaultService) private readonly vault: DocumentVaultService,
    @Inject(AnalysisService) private readonly analyses: AnalysisService,
    @Inject(DocxRenderer) private readonly renderer: DocxRenderer,
    @Inject(DraftRepository) private readonly repo: DraftRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(MissingCheckService) private readonly missingCheck: MissingCheckService,
    @Inject(PreparationRepository) private readonly preparations: PreparationRepository,
    @Inject(Db) private readonly db: Db,
  ) {}

  /**
   * D-05 초안 DOCX 내보내기. 확인이 없으면 403. 파일을 먼저 열어 본 뒤 한 트랜잭션에서
   * 이력·상태·감사 기록을 남긴다. 기록은 '내보내기를 요청해 파일을 전달함'을 뜻한다.
   */
  export(draftId: string, dto: ExportDraftDto): { file: Buffer; fileName: string } {
    if (!dto.confirmPlaintextExport) {
      throw new ApiError(403, "EXPORT_NOT_CONFIRMED", "보관함 밖으로 내보내기 확인이 필요합니다.");
    }
    const draft = this.repo.find(fromApiId("DRF", draftId));
    if (!draft) throw new ApiError(404, "NOT_FOUND", "초안을 찾을 수 없습니다.");
    const file = this.repo.file(draft);
    const now = this.clock.now();
    const fileName = dto.fileName ?? this.defaultFileName(draft.templateRowId, now);
    const apiId = toApiId("DRF", draft.publicId);
    this.db.tx(() => {
      this.repo.recordExport(draft, fileName, now);
      this.audit.write({
        actor: "USER",
        channel: "HTTP",
        action: "DRAFT_EXPORTED",
        result: "SUCCEEDED",
        targetType: "DRAFT",
        targetId: apiId,
      });
    });
    return { file, fileName };
  }

  /** 기본 이름 '양식이름_날짜.docx'. 공백은 _로, 파일 이름에 쓸 수 없는 글자는 뺀다. */
  private defaultFileName(templateRowId: number, now: number): string {
    const title = this.templates.draftFields(templateRowId)?.title ?? "서류_초안";
    const safe =
      title
        .replace(/[\\/:*?"<>|\r\n]/g, "")
        .trim()
        .replace(/\s+/g, "_") || "서류_초안";
    return `${safe.slice(0, 100)}_${localDate(now)}.docx`;
  }

  /**
   * D-04 초안 조회. 값은 만든 시점의 값이고 현재 프로필로 바꾸지 않는다. reveal=false면 항목 키에 맞춰 가린다.
   * missing은 조회할 때마다 다시 계산한다.
   */
  get(draftId: string, reveal: boolean): DraftResponse {
    const draft = this.repo.find(fromApiId("DRF", draftId));
    if (!draft) throw new ApiError(404, "NOT_FOUND", "초안을 찾을 수 없습니다.");
    const template = this.templates.draftFields(draft.templateRowId);
    if (!template) throw new ApiError(404, "NOT_FOUND", "초안을 찾을 수 없습니다.");
    const labelOf = new Map(template.fields.map((f) => [f.fieldKey, f.label]));
    const filled = new Map(draft.input.fields.map((f) => [f.fieldKey, f]));
    return {
      draftId: toApiId("DRF", draft.publicId),
      analysisId: draft.analysisUuid === null ? null : toApiId("ANL", draft.analysisUuid),
      approvalId: draft.approvalUuid === null ? "" : toApiId("APR", draft.approvalUuid),
      templateId: template.templateId,
      templateVersion: template.version,
      status: draft.status,
      fields: draft.input.fields.map((f) => ({
        fieldKey: f.fieldKey,
        label: labelOf.get(f.fieldKey) ?? f.fieldKey,
        value: reveal ? f.value : this.profile.mask(f.profileFieldId, f.value),
        masked: !reveal,
        source: { profileFieldId: f.profileFieldId, revision: f.revision },
      })),
      emptyFields: template.fields
        .filter((f) => !filled.has(f.fieldKey))
        .map((f) => ({ fieldKey: f.fieldKey, label: f.label, reason: "NOT_IN_APPROVAL" as const })),
      missing: this.missing(draft),
      exports: this.repo.exports(draft).map((e) => ({ fileName: e.fileName, exportedAt: toIsoSeconds(e.exportedAt) })),
      createdAt: toIsoSeconds(draft.createdAt),
    };
  }

  /**
   * 지금 부족한 필수 항목. 범위는 이 분석의 가장 최근 D-02 범위, 없으면 초안에 쓴 항목만(그 칸은 값이 있어 부족하지 않다).
   * 초안에 값이 있는 입력 칸은 세지 않는다.
   */
  private missing(draft: DraftRow): DraftMissingItem[] {
    const check = draft.analysisRowId === null ? null : this.preparations.latestCheck(draft.analysisRowId);
    if (!check) return [];
    const scope: PreparationScope = check.scope;
    const result = this.missingCheck.evaluate({
      templateId: draft.templateRowId,
      scope,
      today: this.missingCheck.today(),
    });
    const used = new Set(draft.input.fields.map((f) => f.profileFieldId));
    const lacking = (status: string) => status !== "READY" && status !== "OUT_OF_SCOPE";
    return [
      ...result.inputs
        .filter((i) => i.required && lacking(i.status) && !used.has(i.key))
        .map((i) => ({
          type: "INPUT" as const,
          requirementId: i.requirementId,
          label: i.label,
          reason: i.status as DraftMissingItem["reason"],
        })),
      ...result.attachments
        .filter((a) => a.required && lacking(a.status))
        .map((a) => ({
          type: "ATTACHMENT" as const,
          requirementId: a.requirementId,
          label: a.name,
          reason: a.status as DraftMissingItem["reason"],
        })),
    ];
  }

  /**
   * D-03 서류 초안 생성. 승인에 고정한 칸만 복호화해 양식에 넣고, 초안을 보관함에 암호화해 저장한다.
   * 렌더·저장이 실패하면 500 OUTPUT_WRITE_FAILED이고 전부 되돌아가 같은 승인으로 다시 실행할 수 있다.
   */
  create(cmd: {
    approvalId: string;
    operationId: string;
  }): ExecutionOutcome<CreateDraftResponse & { alreadyProcessed: boolean }> {
    const approvalUuid = fromApiId("APR", cmd.approvalId);
    const approvalId = toApiId("APR", approvalUuid);
    try {
      return this.execution.execute<DocumentDraftScope & { targetId?: string }, CreateDraftResponse>(
        { approvalId: approvalUuid, operationId: cmd.operationId, actionType: "DOCUMENT_DRAFT" },
        {
          verify: (scope) => this.verify(scope),
          run: (scope) => this.run(approvalUuid, approvalId, cmd.operationId, scope),
        },
      );
    } catch (e) {
      if (e instanceof ApiError && e.getStatus() !== 404) {
        this.audit.write({
          actor: "USER",
          channel: "HTTP",
          action: "DRAFT_CREATED",
          result: e.getStatus() === 403 ? "BLOCKED" : "FAILED",
          reasonCode: e.code,
          approvalId,
          operationId: cmd.operationId,
        });
      }
      throw e;
    }
  }

  /** 고정한 개인정보 revision, 문서 버전, 양식 행이 모두 지금과 같은지. 하나라도 다르면 409 */
  private verify(scope: DocumentDraftScope): void {
    const fieldsMatch = this.profile.revisionsMatch(
      scope.fields.map((f) => ({ fieldId: f.profileFieldId, revision: f.revision })),
    );
    const documentsMatch = scope.documents.every((d) => this.vault.versionOf(d.documentId)?.version === d.version);
    const template = this.templates.forApproval(scope.templateId);
    if (!fieldsMatch || !documentsMatch || template.version !== scope.templateVersion) throw staleApproval();
  }

  private run(
    approvalUuid: string,
    approvalId: string,
    operationId: string,
    scope: DocumentDraftScope,
  ): ExecutionOutcome<CreateDraftResponse> {
    const now = this.clock.now();
    let template: ReturnType<TemplateService["forDraft"]>;
    try {
      template = this.templates.forDraft(scope.templateId);
    } catch {
      throw outputFailed();
    }
    if (!template || template.version !== scope.templateVersion) throw staleApproval();

    const approved = new Map(scope.fields.map((f) => [f.fieldKey, f]));
    const input: DraftInputEnvelope = { fields: [] };
    const values: Record<string, string> = {};
    const filledFields: DraftFilledField[] = [];
    const emptyFields: DraftEmptyField[] = [];
    for (const f of template.fields) {
      const mapping = approved.get(f.fieldKey);
      if (!mapping) {
        values[f.fieldKey] = "";
        emptyFields.push({ fieldKey: f.fieldKey, label: f.label, reason: "NOT_IN_APPROVAL" });
        continue;
      }
      const v = this.profile.draftValue(mapping.profileFieldId, mapping.revision);
      if (!v) throw staleApproval();
      values[f.fieldKey] = v.value;
      input.fields.push({
        fieldKey: f.fieldKey,
        value: v.value,
        profileFieldId: mapping.profileFieldId,
        revision: mapping.revision,
      });
      filledFields.push({ fieldKey: f.fieldKey, label: f.label, maskedValue: v.maskedValue });
    }

    const publicId = randomUUID();
    try {
      const file = this.renderer.render(template.docx, values);
      this.repo.insert({
        publicId,
        templateRowId: template.rowId,
        analysisRowId: scope.analysisId === null ? null : this.analyses.forPreparation(scope.analysisId).rowId,
        approvalUuid,
        input,
        file,
        now,
      });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw outputFailed();
    }
    const draftId = toApiId("DRF", publicId);
    this.audit.write({
      actor: "USER",
      channel: "HTTP",
      action: "DRAFT_CREATED",
      result: "SUCCEEDED",
      approvalId,
      operationId,
      targetType: "DRAFT",
      targetId: draftId,
      usedFields: input.fields.map((f) => f.profileFieldId),
    });
    return {
      status: 201,
      body: {
        draftId,
        analysisId: scope.analysisId,
        templateId: template.templateId,
        templateVersion: template.version,
        status: "CREATED",
        filledFields,
        emptyFields,
        approvalId,
        createdAt: toIsoSeconds(now),
      },
    };
  }
}

const outputFailed = () => new ApiError(500, "OUTPUT_WRITE_FAILED", "서류 초안을 만들거나 저장하지 못했습니다.");
