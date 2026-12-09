import type { AuditLogItem } from "../api/types";
import { actionLabel, resultLabel } from "../lib/labels";
import { formatClock } from "../lib/time";

/** Figma "처리 기록 행": 제목·설명 / 시각·결과. */
export function AuditRow({ log }: { log: AuditLogItem }) {
  return (
    <div className="row log-row">
      <div className="row-info">
        <p className="row-title">{actionLabel(log.action)}</p>
        <p className="row-sub">{log.message}</p>
      </div>
      <div className="log-meta">
        <span className="muted">{formatClock(log.occurredAt)}</span>
        <span className={log.result === "SUCCEEDED" ? "result" : "result result-bad"}>{resultLabel(log.result)}</span>
      </div>
    </div>
  );
}
