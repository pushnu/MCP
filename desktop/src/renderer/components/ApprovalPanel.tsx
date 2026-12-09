import type { ApprovalResponse, EventValues } from "../api/types";
import { formatSchedule, formatStamp } from "../lib/time";
import { Button } from "./Button";

/**
 * 승인 화면(E-01 결과 → E-03). 실행 전에 무엇이 바뀌는지 서버가 만든 요약을 그대로 보여준다.
 * 메일·AI 응답에 적힌 '승인' 문구는 승인이 아니다. 사용자가 이 버튼을 눌러야만 승인된다.
 */
export function ApprovalPanel({
  approval,
  busy,
  approveLabel,
  onApprove,
  onReject,
}: {
  approval: ApprovalResponse;
  busy: boolean;
  approveLabel: string;
  onApprove: () => void;
  onReject: () => void;
}) {
  const changes = approval.summary.calendarChanges ?? [];
  return (
    <section className="card card-soft" aria-label="승인 요청">
      <p className="card-title-sm">승인이 필요해요</p>
      <div className="kv-list">
        <div className="kv">
          <span className="kv-key">하는 일</span>
          <span className="kv-value">{approval.summary.output}</span>
        </div>
        {approval.summary.usedFields.length > 0 && (
          <div className="kv">
            <span className="kv-key">쓰는 정보</span>
            <span className="kv-value">{approval.summary.usedFields.join(", ")}</span>
          </div>
        )}
        {approval.summary.calendarChanges === null && approval.summary.resources.length > 0 && (
          <div className="kv">
            <span className="kv-key">쓰는 자료</span>
            <span className="kv-value">{approval.summary.resources.join(", ")}</span>
          </div>
        )}
        {changes.map((c, i) => (
          <div className="kv" key={c.candidateId ?? c.eventId ?? i}>
            <span className="kv-key">{c.after === null ? "삭제" : c.before === null ? "등록" : "변경"}</span>
            <span className="kv-value">
              {c.before !== null && c.after !== null
                ? `${describe(c.before)} → ${describe(c.after)}`
                : describe(c.after ?? c.before)}
              {c.conflictNote !== null && ` · ${c.conflictNote}`}
            </span>
          </div>
        ))}
        <div className="kv">
          <span className="kv-key">외부 전송</span>
          <span className="kv-value">{approval.summary.externalTransfer}</span>
        </div>
        <div className="kv">
          <span className="kv-key">유효 시간</span>
          <span className="kv-value">{formatStamp(approval.expiresAt)}까지</span>
        </div>
      </div>
      <div className="form-actions">
        <Button onClick={onReject} disabled={busy}>
          거절
        </Button>
        <Button variant="primary" onClick={onApprove} disabled={busy}>
          {approveLabel}
        </Button>
      </div>
    </section>
  );
}

function describe(v: EventValues | null): string {
  if (v === null) return "";
  const where = v.location === null || v.location === "" ? "" : ` · ${v.location}`;
  return `${v.title} · ${formatSchedule(v.start, v.end, v.allDay)}${where}`;
}
