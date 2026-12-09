import { useEffect, useState, type ReactNode } from "react";
import { messageOf } from "../api/client";
import {
  checkPreparation,
  createApproval,
  createDraft,
  decideApproval,
  exportDraft,
  getDraft,
  listTemplates,
} from "../api/endpoints";
import type {
  ApprovalResponse,
  DraftDetail,
  PreparationResponse,
  PreparationAttachmentItem,
  PreparationInputItem,
  TemplateItem,
} from "../api/types";
import { useApp } from "../app-state";
import { ApprovalPanel } from "../components/ApprovalPanel";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { DOCUMENT_TYPES, PROFILE_CATEGORIES, docTypeLabel, prepStatusLabel } from "../lib/labels";
import { formatStamp, kstParts } from "../lib/time";

type Form = PreparationResponse["forms"][number];

/** 처음 고른 조회 범위. 계좌번호 같은 금융 정보와 신분증은 사용자가 직접 켠다. */
const DEFAULT_CATEGORIES = ["BASIC", "CONTACT", "EDUCATION", "CAREER"];
const DEFAULT_DOC_TYPES = ["RESUME", "CERTIFICATE", "TRANSCRIPT", "ASSIGNMENT", "PHOTO"];

/**
 * 서류 준비(화면 설계 없음, 기존 카드·승인 모양으로 만든다).
 * 양식(D-01)과 조회 범위를 고르고 준비 상태(D-02)를 본 뒤, 승인(E-01·E-03)을 거쳐 초안(D-03)을 만들고
 * 초안(D-04)을 확인해 DOCX로 내보낸다(D-05).
 */
export function PrepareScreen({ analysisId, sourceTitle }: { analysisId: string; sourceTitle: string }) {
  const { go } = useApp();
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [categories, setCategories] = useState<string[]>(DEFAULT_CATEGORIES);
  const [docTypes, setDocTypes] = useState<string[]>(DEFAULT_DOC_TYPES);
  const [result, setResult] = useState<PreparationResponse | null>(null);
  const [approval, setApproval] = useState<{ form: Form; approval: ApprovalResponse } | null>(null);
  const [draft, setDraft] = useState<{ draftId: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    listTemplates()
      .then((r) => setTemplates(r.items))
      .catch((e) => setError(messageOf(e)));
  }, []);

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  async function check() {
    setBusy(true);
    setError(null);
    setInfo(null);
    setApproval(null);
    try {
      setResult(
        await checkPreparation(analysisId, {
          ...(templateId === "" ? {} : { templateId }),
          scope: { profileCategories: categories, documentTypes: docTypes },
        }),
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function requestDraft(form: Form) {
    if (result === null || form.templateId === null) return;
    const template = templates.find((t) => t.templateId === form.templateId);
    if (template === undefined) {
      setError("양식 정보를 찾지 못했어요. 다시 확인해 주세요.");
      return;
    }
    const fieldMappings = mappingsFor(template, result.inputInfo.items);
    if (fieldMappings.length === 0) {
      setError("이 양식에 채울 개인정보가 없어요. 개인정보 항목을 먼저 저장하거나 조회 범위를 넓혀 주세요.");
      return;
    }
    const documentIds = [
      ...new Set(
        result.attachments.items
          .filter((a) => a.status === "READY" && a.documentId !== null)
          .map((a) => a.documentId as string),
      ),
    ];
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const created = await createApproval({
        actionType: "DOCUMENT_DRAFT",
        purpose: `${form.name} 초안 작성`.slice(0, 200),
        analysisId,
        target: { templateId: form.templateId, fieldMappings, documentIds },
      });
      setApproval({ form, approval: created });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: "APPROVE" | "REJECT") {
    if (approval === null) return;
    setBusy(true);
    setError(null);
    try {
      const a = approval.approval;
      await decideApproval(a.approvalId, decision, a.scopeHash);
      if (decision === "REJECT") {
        setApproval(null);
        setInfo("승인을 거절했어요. 초안을 만들지 않았어요.");
        return;
      }
      // 같은 승인으로 다시 보내도 한 번만 실행되도록 operationId를 새로 만든다(명세 4.5).
      const created = await createDraft(a.approvalId, crypto.randomUUID());
      setDraft({ draftId: created.draftId, name: approval.form.name });
      await check();
      setInfo(`${approval.form.name} 초안을 보관함 안에 만들었어요.`);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page">
      <PageHeader title="서류 준비">
        <Button onClick={() => go({ name: "work" })}>메일로 돌아가기</Button>
      </PageHeader>
      <Notice message={error} />
      <Notice message={info} tone="info" />

      <section className="card" aria-label="양식과 조회 범위">
        <div className="row-info">
          <h2 className="card-title">{sourceTitle}</h2>
          <p className="card-desc">
            낼 서류에 필요한 정보가 보관함에 있는지 확인해요. 고른 범위 안의 자료만 보고, 자격이나 제출 가능 여부는
            판단하지 않아요.
          </p>
        </div>
        <label className="field">
          <span className="field-label">양식</span>
          <select className="select" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">메일 분석에서 찾은 양식</option>
            {templates.map((t) => (
              <option key={t.templateId} value={t.templateId}>
                {t.name} v{t.version}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="scope-group">
          <legend className="field-label">조회할 개인정보</legend>
          <div className="scope-options">
            {PROFILE_CATEGORIES.map((c) => (
              <label key={c.category} className="scope-option">
                <input
                  type="checkbox"
                  checked={categories.includes(c.category)}
                  onChange={() => setCategories((prev) => toggle(prev, c.category))}
                />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="scope-group">
          <legend className="field-label">조회할 문서</legend>
          <div className="scope-options">
            {DOCUMENT_TYPES.map((d) => (
              <label key={d.docType} className="scope-option">
                <input
                  type="checkbox"
                  checked={docTypes.includes(d.docType)}
                  onChange={() => setDocTypes((prev) => toggle(prev, d.docType))}
                />
                {d.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="form-actions">
          <Button variant="primary" onClick={() => void check()} disabled={busy}>
            {result === null ? "준비 상태 확인" : "다시 확인"}
          </Button>
        </div>
      </section>

      {result !== null && (
        <PreparationResult
          result={result}
          busy={busy}
          onDraft={(form) => void requestDraft(form)}
          onOpenDraft={(form) => form.draftId !== null && setDraft({ draftId: form.draftId, name: form.name })}
          onFillProfile={() => go({ name: "files" })}
        />
      )}

      {approval !== null && (
        <ApprovalPanel
          approval={approval.approval}
          busy={busy}
          approveLabel="승인하고 초안 만들기"
          onApprove={() => void decide("APPROVE")}
          onReject={() => void decide("REJECT")}
        />
      )}

      {draft !== null && <DraftCard key={draft.draftId} draftId={draft.draftId} templateName={draft.name} />}
    </main>
  );
}

/** 양식 칸마다 같은 개인정보 키로 준비된 항목을 잇는다. 준비되지 않은 칸은 빼서 비워 둔다. */
export function mappingsFor(template: TemplateItem, items: PreparationInputItem[]) {
  const ready = new Map(
    items.filter((i) => i.status === "READY" && i.key !== null && i.profileFieldId !== null).map((i) => [i.key, i]),
  );
  return template.fields.flatMap((f) => {
    const item = f.profileKey === null ? undefined : ready.get(f.profileKey);
    return item === undefined ? [] : [{ fieldKey: f.fieldKey, profileFieldId: item.profileFieldId as string }];
  });
}

function statusClass(status: string): string {
  if (status === "READY" || status === "DRAFTED" || status === "NOT_REQUIRED") return "badge badge-ok";
  if (status === "OUT_OF_SCOPE" || status === "CHECK_NEEDED" || status === "TO_BE_DRAFTED") return "badge badge-muted";
  if (status === "PARTIALLY_READY") return "badge";
  return "badge badge-warn";
}

function PreparationResult({
  result,
  busy,
  onDraft,
  onOpenDraft,
  onFillProfile,
}: {
  result: PreparationResponse;
  busy: boolean;
  onDraft: (form: Form) => void;
  onOpenDraft: (form: Form) => void;
  onFillProfile: () => void;
}) {
  const lacking = result.inputInfo.missingCount + result.attachments.missingCount;
  return (
    <section className="card" aria-label="준비 상태">
      <div className="row">
        <p className="card-title-sm">준비 상태</p>
        <span className={statusClass(result.overall)}>{prepStatusLabel(result.overall)}</span>
      </div>
      <p className="row-sub">{formatStamp(result.checkedAt)}에 확인했어요.</p>

      <Group title="입력 정보" status={result.inputInfo.status}>
        {result.inputInfo.items.map((i) => (
          <Item key={i.requirementId} label={i.label} required={i.required} status={i.status} detail={i.maskedValue} />
        ))}
      </Group>
      <Group title="첨부 정보" status={result.attachments.status}>
        {result.attachments.items.map((a) => (
          <Item
            key={a.requirementId}
            label={`${a.name} · ${docTypeLabel(a.docType)}`}
            required={a.required}
            status={a.status}
            detail={attachmentDetail(a)}
          />
        ))}
      </Group>
      {lacking > 0 && (
        <div className="row">
          <p className="row-sub">
            부족한 정보는 내 자료에서 개인정보를 저장하거나 문서를 올리면 다시 확인할 때 반영돼요.
          </p>
          <Button onClick={onFillProfile}>내 자료로 가기</Button>
        </div>
      )}

      <div className="divider" />
      <p className="row-title">작성할 양식</p>
      {result.forms.map((f) => (
        <div className="row" key={`${f.requirementId}-${f.templateId}`}>
          <div className="row-info">
            <p className="row-title">{f.name}</p>
            <p className="row-sub">입력 정보 {f.inputRequirementIds.length}개를 채워요.</p>
          </div>
          <div className="actions">
            <span className={statusClass(f.status)}>{prepStatusLabel(f.status)}</span>
            {f.status === "DRAFTED" && f.draftId !== null && <Button onClick={() => onOpenDraft(f)}>초안 열기</Button>}
            {f.templateId !== null && (
              <Button
                variant={f.status === "DRAFTED" ? "secondary" : "primary"}
                onClick={() => onDraft(f)}
                disabled={busy}
              >
                {f.status === "DRAFTED" ? "다시 만들기" : "초안 만들기"}
              </Button>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

function attachmentDetail(a: PreparationAttachmentItem): string | null {
  const parts: string[] = [];
  if (a.issuedAt !== null) parts.push(`발급 ${a.issuedAt}`);
  if (a.expiresAt !== null) parts.push(`만료 ${a.expiresAt}`);
  if (a.maxIssueAgeDays !== null) parts.push(`발급 ${a.maxIssueAgeDays}일 이내`);
  return parts.length === 0 ? null : parts.join(" · ");
}

function Group({ title, status, children }: { title: string; status: string; children: ReactNode }) {
  return (
    <>
      <div className="divider" />
      <div className="row">
        <p className="row-title">{title}</p>
        <span className={statusClass(status)}>{prepStatusLabel(status)}</span>
      </div>
      <div className="check-list compact">{children}</div>
    </>
  );
}

function Item({
  label,
  required,
  status,
  detail,
}: {
  label: string;
  required: boolean;
  status: string;
  detail: string | null;
}) {
  return (
    <div className="check-row">
      <span>
        {label}
        {!required && <span className="row-sub"> (선택)</span>}
        {detail !== null && <span className="row-sub"> · {detail}</span>}
      </span>
      <span className={statusClass(status)}>{prepStatusLabel(status)}</span>
    </div>
  );
}

const MISSING_TYPE: Record<string, string> = { INPUT: "입력", ATTACHMENT: "첨부" };

/** D-04 초안 보기와 D-05 내보내기. 내보낸 사본은 보관함 밖 평문이라 한 번 더 확인한다. */
function DraftCard({ draftId, templateName }: { draftId: string; templateName: string }) {
  const [draft, setDraft] = useState<DraftDetail | null>(null);
  const [reveal, setReveal] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getDraft(draftId, reveal)
      .then((d) => !cancelled && setDraft(d))
      .catch((e) => !cancelled && setError(messageOf(e)));
    return () => {
      cancelled = true;
    };
  }, [draftId, reveal, reload]);

  async function exportFile() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const r = await exportDraft(draftId, defaultFileName(templateName));
      setConfirming(false);
      if (r !== null) {
        setInfo(`${r.fileName}(으)로 내보냈어요.`);
        setReload((n) => n + 1);
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-label="초안">
      <div className="row">
        <div className="row-info">
          <p className="card-title-sm">{templateName} 초안</p>
          {draft !== null && (
            <p className="row-sub">
              양식 v{draft.templateVersion} · {formatStamp(draft.createdAt)} 생성 ·{" "}
              {draft.status === "EXPORTED" ? "내보냄" : "보관함 안에 암호화해 저장됨"}
            </p>
          )}
        </div>
        <div className="actions">
          <Button onClick={() => setReveal((v) => !v)} disabled={draft === null}>
            {reveal ? "값 가리기" : "값 보기"}
          </Button>
          <Button variant="primary" onClick={() => setConfirming(true)} disabled={draft === null || busy}>
            DOCX로 내보내기
          </Button>
        </div>
      </div>
      <Notice message={error} />
      <Notice message={info} tone="info" />
      {confirming && (
        <div className="card card-soft" role="alertdialog" aria-label="내보내기 확인">
          <p className="card-title-sm">내보낸 사본은 보관함의 보호를 받지 않습니다</p>
          <p className="row-sub">
            고른 폴더에 개인정보가 그대로 담긴 DOCX 파일이 생겨요. 제출한 뒤에는 직접 지워 주세요.
          </p>
          <div className="form-actions">
            <Button onClick={() => setConfirming(false)} disabled={busy}>
              취소
            </Button>
            <Button variant="primary" onClick={() => void exportFile()} disabled={busy}>
              {busy ? "내보내는 중" : "알고 내보내기"}
            </Button>
          </div>
        </div>
      )}
      {draft !== null && (
        <>
          <div className="kv-list">
            {draft.fields.map((f) => (
              <div className="kv" key={f.fieldKey}>
                <span className="kv-key">{f.label}</span>
                <span className="kv-value">{f.value ?? "-"}</span>
              </div>
            ))}
            {draft.emptyFields.map((f) => (
              <div className="kv" key={f.fieldKey}>
                <span className="kv-key">{f.label}</span>
                <span className="kv-value row-sub">비어 있음 · 내보낸 파일에 직접 적어 주세요</span>
              </div>
            ))}
          </div>
          {draft.emptyFields.length > 0 && (
            <p className="card-desc">
              승인에 넣지 않은 칸과 작성일처럼 양식에만 있는 빈 칸은 초안에 넣지 않았어요. 제출하는 날 내보낸 파일에서
              직접 채워 주세요.
            </p>
          )}
          {draft.missing.length > 0 && (
            <>
              <div className="divider" />
              <p className="row-title">아직 부족한 필수 항목</p>
              <div className="check-list compact">
                {draft.missing.map((m) => (
                  <div className="check-row" key={m.requirementId}>
                    <span>
                      {m.label}
                      <span className="row-sub"> · {MISSING_TYPE[m.type]}</span>
                    </span>
                    <span className="badge badge-warn">{prepStatusLabel(m.reason)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {draft.exports.length > 0 && (
            <>
              <div className="divider" />
              <p className="row-title">내보낸 기록</p>
              {draft.exports.map((x) => (
                <p className="row-sub" key={`${x.fileName}-${x.exportedAt}`}>
                  {x.fileName} · {formatStamp(x.exportedAt)}
                </p>
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}

/** 명세 기본값 '양식이름_날짜.docx'와 같은 모양(한국 날짜). */
export function defaultFileName(templateName: string, now = new Date()): string {
  const p = kstParts(now.toISOString());
  const date = `${p.year}${String(p.month).padStart(2, "0")}${String(p.day).padStart(2, "0")}`;
  return `${templateName.replaceAll(/\s+/g, "_")}_${date}.docx`;
}
