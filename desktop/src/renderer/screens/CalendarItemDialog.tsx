import { useEffect, useState } from "react";
import { messageOf } from "../api/client";
import {
  checkCandidates,
  createApproval,
  createEvents,
  decideApproval,
  deleteEvent,
  getCandidate,
} from "../api/endpoints";
import type { ApprovalResponse, CandidateDetail, CheckResponse, EventItem } from "../api/types";
import { useApp } from "../app-state";
import { ApprovalPanel } from "../components/ApprovalPanel";
import { Button } from "../components/Button";
import { Modal } from "../components/Modal";
import { Notice } from "../components/Notice";
import { reasonLabel, verdictLabel } from "../lib/labels";
import { formatSchedule } from "../lib/time";

export type CalendarItem = { type: "event"; event: EventItem } | { type: "candidate"; candidateId: string };

type Check = CheckResponse["results"][number];

const CREATE_MESSAGES: Record<string, string> = {
  CREATED: "일정을 등록했어요.",
  ALREADY_REGISTERED: "이미 등록된 일정이에요.",
  SKIPPED_DUPLICATE: "같은 일정이 있어 등록하지 않았어요.",
  BLOCKED_CONFLICT: "다른 일정과 겹쳐 등록하지 않았어요. 겹쳐도 등록하려면 다시 승인해 주세요.",
  BLOCKED_STALE: "후보가 바뀌어 등록하지 않았어요. 다시 확인해 주세요.",
};

/**
 * 달력의 '일정 보기'.
 * - 검토 대기 후보: 충돌·중복 확인(G-06) → 승인 요청(E-01) → 승인(E-03) → 등록(H-01)
 * - 등록된 일정: 승인 요청(E-01) → 승인(E-03) → 삭제(H-04)
 */
export function CalendarItemDialog({
  item,
  onClose,
  onChanged,
}: {
  item: CalendarItem;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { go } = useApp();
  const [candidate, setCandidate] = useState<CandidateDetail | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [allowConflict, setAllowConflict] = useState(false);
  const [approval, setApproval] = useState<ApprovalResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (item.type !== "candidate") return;
    let cancelled = false;
    (async () => {
      try {
        const detail = await getCandidate(item.candidateId);
        if (cancelled) return;
        setCandidate(detail);
        if (detail.status === "PENDING_REVIEW") {
          const r = await checkCandidates([detail.candidateId]);
          if (!cancelled) setCheck(r.results[0] ?? null);
        }
      } catch (e) {
        if (!cancelled) setError(messageOf(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [item]);

  async function requestApproval() {
    setBusy(true);
    setError(null);
    try {
      if (item.type === "candidate" && candidate !== null) {
        setApproval(
          await createApproval({
            actionType: "CALENDAR_CREATE",
            purpose: "일정 후보를 로컬 캘린더에 등록",
            analysisId: candidate.origin.analysisId,
            target: {
              candidates: [{ candidateId: candidate.candidateId, revision: candidate.revision, allowConflict }],
            },
          }),
        );
      } else if (item.type === "event") {
        setApproval(
          await createApproval({
            actionType: "CALENDAR_DELETE",
            purpose: "등록된 일정을 로컬 캘린더에서 삭제",
            target: {
              eventId: item.event.eventId,
              eventRevision: item.event.revision,
              fromCandidateId: item.event.origin.candidateId,
            },
          }),
        );
      }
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
      await decideApproval(approval.approvalId, decision, approval.scopeHash);
      if (decision === "REJECT") {
        setApproval(null);
        setDone("승인을 거절했어요. 아무것도 바뀌지 않았어요.");
        return;
      }
      // 같은 승인으로 다시 보내도 한 번만 실행되도록 operationId를 새로 만든다(명세 4.5).
      const operationId = crypto.randomUUID();
      if (item.type === "candidate") {
        const r = await createEvents(approval.approvalId, operationId);
        const status = r.results[0]?.status ?? "CREATED";
        setDone(CREATE_MESSAGES[status] ?? "처리했어요.");
      } else {
        await deleteEvent(item.event.eventId, approval.approvalId, operationId);
        setDone("일정을 삭제했어요.");
      }
      setApproval(null);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const title = item.type === "event" ? item.event.title : (candidate?.title ?? "일정 후보");
  const view = item.type === "event" ? item.event : candidate;

  return (
    <Modal title={title} onClose={onClose}>
      <div className="modal-body">
        {view !== null && (
          <div className="kv-list">
            <div className="kv">
              <span className="kv-key">상태</span>
              <span className="kv-value">
                {item.type === "event" ? "등록된 일정" : candidate?.status === "REGISTERED" ? "등록됨" : "검토 대기"}
              </span>
            </div>
            <div className="kv">
              <span className="kv-key">날짜·시간</span>
              <span className="kv-value">{formatSchedule(view.start, view.end, view.allDay)}</span>
            </div>
            {view.location !== null && view.location !== "" && (
              <div className="kv">
                <span className="kv-key">장소</span>
                <span className="kv-value">{view.location}</span>
              </div>
            )}
          </div>
        )}
        {candidate !== null && candidate.confirmationReasons.length > 0 && (
          <p>확인할 점: {candidate.confirmationReasons.map(reasonLabel).join(", ")}</p>
        )}
        {check !== null && (
          <div>
            <p>{verdictLabel(check.verdict)}</p>
            {check.conflicts.map((c, i) => (
              <p key={c.eventId ?? c.candidateId ?? i} className="row-sub">
                겹치는 일정: {c.title} · {formatSchedule(c.start, c.end, false)} ({c.overlapMinutes}분)
              </p>
            ))}
            {check.verdict === "CONFLICT" && (
              <label className="actions" style={{ marginTop: 8 }}>
                <input type="checkbox" checked={allowConflict} onChange={(e) => setAllowConflict(e.target.checked)} />
                겹쳐도 등록할게요
              </label>
            )}
          </div>
        )}
        <Notice message={error} />
        <Notice message={done} tone="info" />
        {approval !== null && (
          <ApprovalPanel
            approval={approval}
            busy={busy}
            approveLabel={item.type === "event" ? "승인하고 삭제" : "승인하고 등록"}
            onApprove={() => void decide("APPROVE")}
            onReject={() => void decide("REJECT")}
          />
        )}
      </div>
      {approval === null && done === null && (
        <div className="form-actions">
          {item.type === "candidate" && candidate?.status === "PENDING_REVIEW" && (
            <>
              <Button
                onClick={() =>
                  go({ name: "findSchedule", sourceId: candidate.origin.sourceId, candidateId: candidate.candidateId })
                }
              >
                열고 수정
              </Button>
              <Button
                variant="primary"
                onClick={() => void requestApproval()}
                disabled={
                  busy ||
                  check === null ||
                  check.verdict === "DUPLICATE" ||
                  (check.verdict === "CONFLICT" && !allowConflict)
                }
              >
                일정 등록
              </Button>
            </>
          )}
          {item.type === "event" && (
            <Button variant="danger" onClick={() => void requestApproval()} disabled={busy}>
              일정 삭제
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}
