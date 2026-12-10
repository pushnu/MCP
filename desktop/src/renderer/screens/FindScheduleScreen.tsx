import { useCallback, useEffect, useState } from "react";
import { messageOf } from "../api/client";
import {
  createAnalysis,
  getAnalysis,
  getCandidate,
  getSource,
  listCandidates,
  previewAnalysis,
  updateCandidate,
} from "../api/endpoints";
import type { CandidateDetail, CandidateItem, PreviewResponse, SourceDetail } from "../api/types";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { Modal } from "../components/Modal";
import { Notice } from "../components/Notice";
import { SaveChecklist, ScheduleFormCard } from "../components/ScheduleFormCard";
import { reasonLabel } from "../lib/labels";
import { candidatePatch, EMPTY_FORM, formFromCandidate, type ScheduleForm } from "../lib/time";

const POLL_MS = 1500;
// 백엔드가 이 PC의 Ollama를 기다리는 300초(OLLAMA_TIMEOUT_MS)보다 오래 기다린다.
const POLL_LIMIT = 220;

type Phase = "loading" | "start" | "analyzing" | "ready";

/**
 * Figma "일정 후보 · 날짜와 시간 선택".
 * 메일 내용을 AI로 보내기 전에 보낼 내용을 보여주고(C-03) 확인을 받아 분석한다(C-04·C-05).
 * 찾은 후보는 사용자가 날짜·시간을 고쳐 저장한다(G-05).
 */
export function FindScheduleScreen({ sourceId, candidateId }: { sourceId: string | null; candidateId?: string }) {
  const { go, markSaved, aiConfigured } = useApp();
  const [phase, setPhase] = useState<Phase>("loading");
  const [source, setSource] = useState<SourceDetail | null>(null);
  const [candidates, setCandidates] = useState<CandidateItem[]>([]);
  const [current, setCurrent] = useState<CandidateDetail | null>(null);
  const [form, setForm] = useState<ScheduleForm>(EMPTY_FORM);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>([]);

  const selectCandidate = useCallback(async (id: string) => {
    setError(null);
    setInfo(null);
    try {
      const detail = await getCandidate(id);
      setCurrent(detail);
      setForm(formFromCandidate(detail));
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  const loadCandidates = useCallback(
    async (q: { sourceId?: string; analysisId?: string }) => {
      const list = await listCandidates({ ...q, status: ["PENDING_REVIEW"] });
      setCandidates(list.items);
      if (list.items.length > 0) await selectCandidate(list.items[0].candidateId);
      return list.items;
    },
    [selectCandidate],
  );

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        if (candidateId !== undefined) {
          const detail = await getCandidate(candidateId);
          if (cancelled) return;
          setCurrent(detail);
          setForm(formFromCandidate(detail));
          setCandidates([detail]);
          const sid = sourceId ?? detail.origin.sourceId;
          if (sid !== null) setSource(await getSource(sid));
          setPhase("ready");
          return;
        }
        if (sourceId === null) return setPhase("start");
        setSource(await getSource(sourceId));
        if (cancelled) return;
        const items = await loadCandidates({ sourceId });
        if (!cancelled) setPhase(items.length > 0 ? "ready" : "start");
      } catch (e) {
        if (!cancelled) {
          setError(messageOf(e));
          setPhase("start");
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [sourceId, candidateId, loadCandidates]);

  async function askPreview() {
    if (source === null) return;
    setBusy(true);
    setError(null);
    try {
      setPreview(await previewAnalysis(source.sourceId));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function runAnalysis(p: PreviewResponse) {
    if (source === null) return;
    setPreview(null);
    setPhase("analyzing");
    setError(null);
    try {
      const created = await createAnalysis(source.sourceId, p);
      for (let i = 0; i < POLL_LIMIT; i++) {
        const a = await getAnalysis(created.analysisId);
        if (a.status === "SUCCEEDED") {
          const items = await loadCandidates({ analysisId: a.analysisId });
          if (items.length === 0) setInfo("메일에서 일정을 찾지 못했어요.");
          setPhase(items.length > 0 ? "ready" : "start");
          return;
        }
        if (a.status === "FAILED") {
          setError(a.error?.message ?? "일정을 찾지 못했어요. 잠시 후 다시 시도해 주세요.");
          setPhase("start");
          return;
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      setError("분석이 오래 걸리고 있어요. 잠시 후 다시 열어 주세요.");
      setPhase("start");
    } catch (e) {
      setError(messageOf(e));
      setPhase("start");
    }
  }

  async function save() {
    if (current === null) return;
    const patch = candidatePatch(form, current.revision, current.kind);
    if (!patch.ok) return setError(patch.message);
    setBusy(true);
    setError(null);
    try {
      const r = await updateCandidate(current.candidateId, patch.body);
      markSaved(r.candidateId);
      setSavedIds((prev) => [...prev, r.candidateId]);
      // 새 revision을 받아 다음 수정에 쓴다. selectCandidate가 안내 문구를 지우므로 그 뒤에 띄운다.
      await selectCandidate(r.candidateId);
      setInfo("일정 후보를 저장했어요. 일정 화면에서 등록할 수 있어요.");
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const quote =
    current?.evidence.map((e) => e.quote).join("\n") ||
    source?.blocks
      .slice(0, 3)
      .map((b) => b.text)
      .join("\n");

  return (
    <>
      <section className="split-list" aria-label="일정 근거">
        <h1 className="split-title-sm">일정 찾기</h1>
        {source !== null && (
          <div className="card card-soft">
            <p className="saved-title" style={{ fontSize: 17 }}>
              {source.title}
            </p>
            <p className="row-sub" style={{ fontSize: 13 }}>
              {source.sender?.name ?? source.sender?.email ?? "보낸 사람 없음"}
            </p>
            {quote !== undefined && quote !== "" && <p className="mail-quote">{quote}</p>}
          </div>
        )}
        {phase === "ready" && (
          <div className="card">
            <p className="card-title-sm">저장 전 확인</p>
            <SaveChecklist form={form} />
          </div>
        )}
      </section>

      <section className="split-main" aria-label="일정 후보 검토">
        <div className="split-caption">
          <span>일정 후보 검토</span>
        </div>
        <Notice message={error} />
        <Notice message={info} tone="info" />
        {phase === "loading" && (
          <div className="card">
            <p className="card-desc">불러오는 중이에요.</p>
          </div>
        )}
        {(phase === "start" || phase === "analyzing") && (
          <div className="card">
            <h2 className="mail-subject">메일에서 일정 찾기</h2>
            <p className="card-desc">
              메일 내용을 AI로 보내 날짜와 시간을 찾아요. 보내기 전에 보낼 내용을 먼저 보여드려요.
            </p>
            {!aiConfigured && (
              <Notice message="AI가 설정되지 않아 일정을 찾을 수 없어요. 이 PC에 Ollama를 설치하고 환경 변수 ROBY_OLLAMA_MODEL에 모델 이름을 넣은 뒤 다시 켜 주세요." />
            )}
            <div className="divider" />
            <div className="form-actions">
              <Button onClick={() => go({ name: "work" })}>메일로 돌아가기</Button>
              <Button
                variant="primary"
                onClick={() => void askPreview()}
                disabled={busy || phase === "analyzing" || source === null || !aiConfigured}
              >
                {phase === "analyzing" ? "찾는 중" : "보낼 내용 확인"}
              </Button>
            </div>
          </div>
        )}
        {phase === "ready" && current !== null && (
          <ScheduleFormCard
            heading={form.title.trim() === "" ? "일정 후보" : form.title}
            description="메일에서 확인한 일정 내용을 선택해 주세요."
            form={form}
            onChange={setForm}
            disabled={busy}
            actions={
              <>
                <Button onClick={() => go({ name: "work" })}>메일로 돌아가기</Button>
                <Button variant="primary" onClick={() => void save()} disabled={busy}>
                  일정 후보 저장
                </Button>
              </>
            }
          >
            {candidates.length > 1 && (
              <div className="actions" role="group" aria-label="찾은 일정 후보">
                {candidates.map((c) => (
                  <button
                    key={c.candidateId}
                    type="button"
                    className={
                      c.candidateId === current.candidateId ? "badge badge-button" : "badge badge-muted badge-button"
                    }
                    aria-pressed={c.candidateId === current.candidateId}
                    onClick={() => void selectCandidate(c.candidateId)}
                  >
                    {c.title}
                    {savedIds.includes(c.candidateId) ? " · 저장됨" : ""}
                  </button>
                ))}
              </div>
            )}
            {current.confirmationReasons.length > 0 && (
              <p className="row-sub">확인할 점: {current.confirmationReasons.map(reasonLabel).join(", ")}</p>
            )}
          </ScheduleFormCard>
        )}
      </section>

      {preview !== null && (
        <TransferPreview
          preview={preview}
          onCancel={() => setPreview(null)}
          onConfirm={() => void runAnalysis(preview)}
        />
      )}
    </>
  );
}

/** C-03 결과를 보여주고 보낼지 묻는다. 확인해야만 C-04를 부른다. */
function TransferPreview({
  preview,
  onCancel,
  onConfirm,
}: {
  preview: PreviewResponse;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const hidden = preview.redactions.filter((r) => r.count > 0);
  return (
    <Modal title="AI로 보낼 내용" onClose={onCancel} closeLabel="취소">
      <div className="modal-body">
        <p>
          아래 내용만 {preview.provider}({preview.model})로 보내요. 서명·받는 사람·첨부파일은 보내지 않아요.
        </p>
        {hidden.length > 0 && <p>가린 정보: {hidden.map((r) => `${r.type} ${r.count}개`).join(", ")}</p>}
        <div className="payload">{preview.payload.blocks.map((b) => b.text).join("\n")}</div>
      </div>
      <div className="form-actions">
        <Button onClick={onCancel}>취소</Button>
        <Button variant="primary" onClick={onConfirm}>
          보내고 일정 찾기
        </Button>
      </div>
    </Modal>
  );
}
