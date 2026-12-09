import { useEffect, useState } from "react";
import { ApiFailure, messageOf } from "../api/client";
import {
  checkCandidates,
  createApproval,
  createEvents,
  decideApproval,
  deleteEvent,
  findEvent,
  getCandidate,
  updateEvent,
} from "../api/endpoints";
import type { ApprovalResponse, CandidateDetail, CheckResponse, EventItem } from "../api/types";
import { useApp } from "../app-state";
import { ApprovalPanel } from "../components/ApprovalPanel";
import { Button } from "../components/Button";
import { Modal } from "../components/Modal";
import { Notice } from "../components/Notice";
import { ScheduleFormCard } from "../components/ScheduleFormCard";
import { diffFieldLabel, diffValue, reasonLabel, verdictLabel } from "../lib/labels";
import { formatSchedule, formFromCandidate, scheduleBody, type ScheduleForm } from "../lib/time";

export type CalendarItem = { type: "event"; event: EventItem } | { type: "candidate"; candidateId: string };

type Check = CheckResponse["results"][number];

const CREATE_MESSAGES: Record<string, string> = {
  CREATED: "일정을 등록했어요.",
  ALREADY_REGISTERED: "이미 등록된 일정이에요.",
  SKIPPED_DUPLICATE: "같은 일정이 있어 등록하지 않았어요.",
  BLOCKED_CONFLICT: "다른 일정과 겹쳐 등록하지 않았어요. 겹쳐도 등록하려면 다시 승인해 주세요.",
  BLOCKED_STALE: "후보가 바뀌어 등록하지 않았어요. 다시 확인해 주세요.",
};

/** 승인 뒤 실행할 일 */
type Action = { type: "create" } | { type: "update"; eventId: string } | { type: "delete"; eventId: string };

const APPROVE_LABEL: Record<Action["type"], string> = {
  create: "승인하고 등록",
  update: "승인하고 바꾸기",
  delete: "승인하고 삭제",
};

/**
 * 달력의 '일정 보기'. 모두 승인 요청(E-01) → 승인(E-03) 뒤에 실행한다.
 * - 새 일정 후보: 충돌·중복 확인(G-06) → 등록(H-01)
 * - 변경 안내 후보(UPDATE): 변경 전후를 보여 주고 대상 일정에 반영(H-03, fromCandidateId)
 * - 취소 안내 후보(CANCEL): 대상 일정을 삭제(H-04, fromCandidateId)
 * - 등록된 일정: 직접 고치기(H-03, changes) 또는 삭제(H-04)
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
  const [approval, setApproval] = useState<{ approval: ApprovalResponse; action: Action } | null>(null);
  const [editing, setEditing] = useState<ScheduleForm | null>(null);
  const [allowEditConflict, setAllowEditConflict] = useState(false);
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
        if (detail.status === "PENDING_REVIEW" && detail.changeType === "CREATE") {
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

  async function ask(build: () => Promise<{ approval: ApprovalResponse; action: Action }>) {
    setBusy(true);
    setError(null);
    try {
      setApproval(await build());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  /** 새 일정 후보 등록 */
  const askCreate = (c: CandidateDetail) =>
    ask(async () => ({
      action: { type: "create" },
      approval: await createApproval({
        actionType: "CALENDAR_CREATE",
        purpose: "일정 후보를 로컬 캘린더에 등록",
        analysisId: c.origin.analysisId,
        target: { candidates: [{ candidateId: c.candidateId, revision: c.revision, allowConflict }] },
      }),
    }));

  /** 변경·취소 안내 후보를 대상 일정에 반영. 대상 일정의 지금 버전을 찾아 함께 고정한다. */
  const askFromCandidate = (c: CandidateDetail) =>
    ask(async () => {
      const eventId = c.relatedEventId;
      if (eventId === null) throw new ApiFailure(404, "NOT_FOUND", "대상 일정을 알 수 없어요.");
      const around = (c.diff?.find((d) => d.field === "start")?.before as string | null | undefined) ?? c.start;
      const event = await findEvent(eventId, around ?? null);
      if (event === null)
        throw new ApiFailure(404, "NOT_FOUND", "대상 일정을 찾지 못했어요. 이미 지운 일정일 수 있어요.");
      const target = {
        eventId,
        eventRevision: event.revision,
        fromCandidateId: c.candidateId,
        candidateRevision: c.revision,
      };
      if (c.changeType === "UPDATE") {
        return {
          action: { type: "update", eventId },
          approval: await createApproval({
            actionType: "CALENDAR_UPDATE",
            purpose: "변경 안내에 따라 등록된 일정 변경",
            analysisId: c.origin.analysisId,
            target: { ...target, allowConflict },
          }),
        };
      }
      return {
        action: { type: "delete", eventId },
        approval: await createApproval({
          actionType: "CALENDAR_DELETE",
          purpose: "취소 안내에 따라 등록된 일정 삭제",
          analysisId: c.origin.analysisId,
          target,
        }),
      };
    });

  /** 등록된 일정을 직접 고친다. 바꿀 값은 승인에 고정되고 H-03은 그 값만 쓴다. */
  function askEdit(event: EventItem, form: ScheduleForm) {
    const r = scheduleBody(form, event.kind);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    void ask(async () => ({
      action: { type: "update", eventId: event.eventId },
      approval: await createApproval({
        actionType: "CALENDAR_UPDATE",
        purpose: "등록된 일정을 직접 수정",
        target: {
          eventId: event.eventId,
          eventRevision: event.revision,
          changes: r.body,
          allowConflict: allowEditConflict,
        },
      }),
    }));
  }

  /** 사용자가 직접 지운다. 일정을 만든 후보는 취소 안내가 아니므로 fromCandidateId로 보내지 않는다. */
  const askDelete = (event: EventItem) =>
    ask(async () => ({
      action: { type: "delete", eventId: event.eventId },
      approval: await createApproval({
        actionType: "CALENDAR_DELETE",
        purpose: "등록된 일정을 로컬 캘린더에서 삭제",
        target: { eventId: event.eventId, eventRevision: event.revision },
      }),
    }));

  async function decide(decision: "APPROVE" | "REJECT") {
    if (approval === null) return;
    const { approval: a, action } = approval;
    setBusy(true);
    setError(null);
    try {
      await decideApproval(a.approvalId, decision, a.scopeHash);
      if (decision === "REJECT") {
        setApproval(null);
        setDone("승인을 거절했어요. 아무것도 바뀌지 않았어요.");
        return;
      }
      // 같은 승인으로 다시 보내도 한 번만 실행되도록 operationId를 새로 만든다(명세 4.5).
      const operationId = crypto.randomUUID();
      if (action.type === "create") {
        const r = await createEvents(a.approvalId, operationId);
        const status = r.results[0]?.status ?? "CREATED";
        setDone(CREATE_MESSAGES[status] ?? "처리했어요.");
      } else if (action.type === "update") {
        await updateEvent(action.eventId, a.approvalId, operationId);
        setDone("일정을 바꿨어요.");
      } else {
        await deleteEvent(action.eventId, a.approvalId, operationId);
        setDone("일정을 삭제했어요.");
      }
      setApproval(null);
      setEditing(null);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const title = item.type === "event" ? item.event.title : (candidate?.title ?? "일정 후보");
  const view = item.type === "event" ? item.event : candidate;
  const pending = candidate !== null && candidate.status === "PENDING_REVIEW";
  const changeType = candidate?.changeType ?? "CREATE";
  const idle = approval === null && done === null;

  return (
    <Modal title={title} onClose={onClose}>
      <div className="modal-body">
        {view !== null && editing === null && (
          <div className="kv-list">
            <div className="kv">
              <span className="kv-key">상태</span>
              <span className="kv-value">{statusText(item, candidate)}</span>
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
        {candidate?.diff != null && candidate.diff.length > 0 && (
          <div className="kv-list" aria-label="바뀌는 내용">
            <p className="row-title">바뀌는 내용</p>
            {candidate.diff.map((d) => (
              <div className="kv" key={d.field}>
                <span className="kv-key">{diffFieldLabel(d.field)}</span>
                <span className="kv-value">
                  {diffValue(d.field, d.before)} → {diffValue(d.field, d.after)}
                </span>
              </div>
            ))}
          </div>
        )}
        {changeType === "CANCEL" && pending && (
          <p className="row-sub">취소 안내에서 나온 후보예요. 반영하면 등록된 일정을 지워요.</p>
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
        {changeType === "UPDATE" && pending && idle && (
          <label className="actions">
            <input type="checkbox" checked={allowConflict} onChange={(e) => setAllowConflict(e.target.checked)} />
            바뀐 시간이 다른 일정과 겹쳐도 반영할게요
          </label>
        )}
        {editing !== null && item.type === "event" && (
          <ScheduleFormCard
            heading="일정 수정"
            description="바꾼 내용은 승인한 뒤에 반영돼요."
            form={editing}
            onChange={setEditing}
            disabled={busy || approval !== null}
          >
            <label className="actions">
              <input
                type="checkbox"
                checked={allowEditConflict}
                onChange={(e) => setAllowEditConflict(e.target.checked)}
                disabled={approval !== null}
              />
              다른 일정과 겹쳐도 바꿀게요
            </label>
          </ScheduleFormCard>
        )}
        <Notice message={error} />
        <Notice message={done} tone="info" />
        {approval !== null && (
          <ApprovalPanel
            approval={approval.approval}
            busy={busy}
            approveLabel={APPROVE_LABEL[approval.action.type]}
            onApprove={() => void decide("APPROVE")}
            onReject={() => void decide("REJECT")}
          />
        )}
      </div>
      {idle && (
        <div className="form-actions">
          {candidate !== null && pending && changeType === "CREATE" && (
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
                onClick={() => void askCreate(candidate)}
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
          {candidate !== null && pending && changeType === "UPDATE" && (
            <Button variant="primary" onClick={() => void askFromCandidate(candidate)} disabled={busy}>
              변경 반영
            </Button>
          )}
          {candidate !== null && pending && changeType === "CANCEL" && (
            <Button variant="danger" onClick={() => void askFromCandidate(candidate)} disabled={busy}>
              일정 취소 반영
            </Button>
          )}
          {item.type === "event" && editing === null && (
            <>
              <Button variant="danger" onClick={() => void askDelete(item.event)} disabled={busy}>
                일정 삭제
              </Button>
              <Button variant="primary" onClick={() => setEditing(formFromCandidate(item.event))} disabled={busy}>
                일정 수정
              </Button>
            </>
          )}
          {item.type === "event" && editing !== null && (
            <>
              <Button onClick={() => setEditing(null)} disabled={busy}>
                수정 취소
              </Button>
              <Button variant="primary" onClick={() => askEdit(item.event, editing)} disabled={busy}>
                바꾸기 요청
              </Button>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function statusText(item: CalendarItem, candidate: CandidateDetail | null): string {
  if (item.type === "event") return "등록된 일정";
  if (candidate?.status === "REGISTERED") return "반영됨";
  if (candidate?.changeType === "UPDATE") return "변경 안내 · 검토 대기";
  if (candidate?.changeType === "CANCEL") return "취소 안내 · 검토 대기";
  return "검토 대기";
}
