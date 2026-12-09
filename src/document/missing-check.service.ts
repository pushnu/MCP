import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { addDays, localDate } from "../calendar/time.js";
import { AfterCommit } from "../core/after-commit.js";
import { Clock } from "../core/clock.js";
import { KeyStore } from "../core/key-store.js";
import { AnalysisService } from "../analysis/analysis.service.js";
import { DocumentVaultService } from "../document-vault/document-vault.service.js";
import { NotificationService } from "../notification/notification.service.js";
import { ProfileService } from "../profile/profile.service.js";
import { PreparationRepository, type PreparationScope } from "./preparation.repository.js";
import type { AttachmentStatus, InputStatus } from "./responses.js";
import { TemplateAssets } from "./template-assets.js";
import { TemplateRepository, type TemplateRow } from "./template.repository.js";

export interface InputCheck {
  requirementId: string;
  key: string;
  label: string;
  required: boolean;
  status: InputStatus;
  profileFieldId: string | null;
  maskedValue: string | null;
}

export interface AttachmentCheck {
  requirementId: string;
  name: string;
  docType: string;
  required: boolean;
  status: AttachmentStatus;
  documentId: string | null;
  documentVersion: number | null;
  expiresAt: string | null;
  issuedAt: string | null;
  maxIssueAgeDays: number | null;
}

export interface MissingCheckResult {
  template: TemplateRow;
  inputs: InputCheck[];
  attachments: AttachmentCheck[];
}

/** 누락 알림의 dedupe_key: "missing|<analysisId>|<requirementId>" */
export const missingKey = (analysisId: string, requirementId: string): string =>
  `missing|${analysisId}|${requirementId}`;
const MISSING_PREFIX = "missing|";

/** 조건을 만족하지 못한 이유. 사용자가 조치하기 쉬운 것을 먼저 보여준다. */
const REASON_ORDER: AttachmentStatus[] = ["ISSUE_TOO_OLD", "EXPIRED", "MISSING"];

/**
 * D-02 판정. 기준은 DB의 양식 요구사항(form_requirements)이고, AI가 찾은 요구사항은 쓰지 않는다.
 * 범위 밖 요구사항은 보관함을 조회하지 않고 OUT_OF_SCOPE로 둔다.
 */
@Injectable()
export class MissingCheckService implements OnModuleInit {
  constructor(
    @Inject(TemplateRepository) private readonly templates: TemplateRepository,
    @Inject(TemplateAssets) private readonly assets: TemplateAssets,
    @Inject(PreparationRepository) private readonly repo: PreparationRepository,
    @Inject(ProfileService) private readonly profile: ProfileService,
    @Inject(DocumentVaultService) private readonly vault: DocumentVaultService,
    @Inject(AnalysisService) private readonly analyses: AnalysisService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(AfterCommit) private readonly afterCommit: AfterCommit,
    @Inject(KeyStore) private readonly keys: KeyStore,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** 개인정보 저장(B-02)·문서 등록(B-04, B-07)·삭제와 알림 refresh 뒤에 다시 계산한다. */
  onModuleInit(): void {
    this.afterCommit.register("recheckOpen", () => this.recheckOpen());
  }

  /** 사용자 PC의 현지 날짜 */
  today(): string {
    return localDate(this.clock.now());
  }

  evaluate(input: { templateId: number; scope: PreparationScope; today: string }): MissingCheckResult {
    const template = this.templates.find(input.templateId);
    if (!template) throw new Error("template not found");
    const labels = this.assets.labels(template.code);
    const inputs: InputCheck[] = [];
    const attachments: AttachmentCheck[] = [];

    for (const r of this.templates.requirements(template.id)) {
      const requirementId = `FRQ_${r.id}`;
      const required = r.isRequired === 1;
      if (r.fieldCode !== null) {
        // 작성일처럼 양식에서만 쓰는 칸은 개인정보와 비교하지 않는다.
        if (r.category === "FORM") continue;
        const item = {
          requirementId,
          key: r.fieldCode,
          label: labels[r.targetKey] ?? r.fieldLabel ?? r.fieldCode,
          required,
        };
        if (!input.scope.profileCategories.includes(r.category ?? "")) {
          inputs.push({ ...item, status: "OUT_OF_SCOPE", profileFieldId: null, maskedValue: null });
          continue;
        }
        const found = this.profile.preparationStatus(r.fieldCode, input.today);
        inputs.push({ ...item, status: found.status, profileFieldId: found.fieldId, maskedValue: found.maskedValue });
        continue;
      }
      const docType = r.docType!;
      const item = {
        requirementId,
        name: labels[r.targetKey] ?? r.docTypeLabel ?? docType,
        docType,
        required,
        maxIssueAgeDays: r.maxIssueAgeDays,
      };
      if (!input.scope.documentTypes.includes(docType)) {
        attachments.push({ ...item, ...EMPTY_DOCUMENT, status: "OUT_OF_SCOPE" });
        continue;
      }
      attachments.push({ ...item, ...this.findDocument(docType, r.maxIssueAgeDays, input.today) });
    }
    return { template, inputs, attachments };
  }

  /**
   * 열린 누락 알림마다 그 분석의 마지막 preparation_checks(scope·양식)로 다시 판정해
   * READY가 됐거나 더는 요구하지 않는 항목의 알림을 해제한다. 새 알림은 만들지 않는다.
   */
  recheckOpen(): void {
    if (!this.keys.unlocked) return;
    const keys = [
      ...this.notifications.openKeys("MISSING_INFO", MISSING_PREFIX),
      ...this.notifications.openKeys("MISSING_ATTACHMENT", MISSING_PREFIX),
    ];
    const byAnalysis = new Map<string, string[]>();
    for (const key of keys) {
      const analysisId = key.split("|")[1] ?? "";
      byAnalysis.set(analysisId, [...(byAnalysis.get(analysisId) ?? []), key]);
    }
    const today = this.today();
    for (const [analysisId, analysisKeys] of byAnalysis) {
      let statuses: Map<string, string>;
      try {
        const analysis = this.analyses.forPreparation(analysisId);
        const check = this.repo.latestCheck(analysis.rowId);
        if (!check || check.templateRowId === null) continue;
        const result = this.evaluate({ templateId: check.templateRowId, scope: check.scope, today });
        statuses = new Map([...result.inputs, ...result.attachments].map((i) => [i.requirementId, i.status]));
      } catch {
        // 분석이 없어졌거나 판정할 수 없으면 이번에는 건너뛴다.
        continue;
      }
      for (const key of analysisKeys) {
        const status = statuses.get(key.split("|")[2] ?? "");
        if (status === undefined || status === "READY") this.notifications.resolve(key);
      }
    }
  }

  /**
   * 첨부 판정: 만료일이 없거나 오늘 이후(당일 포함), 발급일이 없거나 오늘까지,
   * 발급 후 허용 일수가 있으면 발급일이 반드시 있고 그 안이어야 한다.
   * 발급일 내림차순·id 내림차순으로 보고 암호문까지 열리는 첫 문서를 READY로 한다.
   */
  private findDocument(
    docType: string,
    maxIssueAgeDays: number | null,
    today: string,
  ): Omit<AttachmentCheck, "requirementId" | "name" | "docType" | "required" | "maxIssueAgeDays"> {
    const oldestIssue = maxIssueAgeDays === null ? null : addDays(today, -maxIssueAgeDays);
    let best: { reason: AttachmentStatus; doc: ReturnType<DocumentVaultService["documentsOfType"]>[number] } | null =
      null;

    for (const doc of this.vault.documentsOfType(docType)) {
      const futureIssue = doc.issuedOn !== null && doc.issuedOn > today;
      const tooOld = oldestIssue !== null && (doc.issuedOn === null || doc.issuedOn < oldestIssue);
      const expired = doc.expiresOn !== null && doc.expiresOn < today;
      let reason: AttachmentStatus;
      if (futureIssue) reason = "MISSING";
      else if (tooOld) reason = "ISSUE_TOO_OLD";
      else if (expired) reason = "EXPIRED";
      else if (this.vault.canOpen(doc.documentId)) {
        return {
          status: "READY",
          documentId: doc.documentId,
          documentVersion: doc.version,
          expiresAt: doc.expiresOn,
          issuedAt: doc.issuedOn,
        };
      } else reason = "MISSING";
      if (best === null || REASON_ORDER.indexOf(reason) < REASON_ORDER.indexOf(best.reason)) best = { reason, doc };
    }
    // 문서 없음·미래 발급일·복호화 실패는 MISSING이고, 그때는 문서를 가리키지 않는다.
    if (best === null || best.reason === "MISSING") return { ...EMPTY_DOCUMENT, status: "MISSING" };
    return {
      status: best.reason,
      documentId: best.doc.documentId,
      documentVersion: best.doc.version,
      expiresAt: best.doc.expiresOn,
      issuedAt: best.doc.issuedOn,
    };
  }
}

const EMPTY_DOCUMENT = { documentId: null, documentVersion: null, expiresAt: null, issuedAt: null };
