import { useEffect, useState } from "react";
import { messageOf } from "../api/client";
import { listAuditLogs } from "../api/endpoints";
import type { AuditLogItem } from "../api/types";
import { useApp } from "../app-state";
import { AuditRow } from "../components/AuditRow";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";

/**
 * 필터 → I-03 result.
 * - 실패: FAILED
 * - 시연: BLOCKED. 시연 시나리오 8단계가 '승인 안 된 요청 차단' 기록을 보여주는 것이라 차단 기록으로 묶었다.
 */
export const FILTERS = [
  { key: "all", label: "전체", result: undefined },
  { key: "failed", label: "실패", result: "FAILED" },
  { key: "demo", label: "시연", result: "BLOCKED" },
] as const;

type FilterKey = (typeof FILTERS)[number]["key"];

/** Figma "처리 기록 · 전체·실패·시연": 이번 앱 실행 중(앱 시작 시각 이후) 기록만 보여준다. */
export function HistoryScreen() {
  const { go, startedAt } = useApp();
  const [filter, setFilter] = useState<FilterKey>("all");
  // cursors[i]는 i+1쪽을 여는 커서. 1쪽은 커서 없음.
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [page, setPage] = useState(0);
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const result = FILTERS.find((f) => f.key === filter)?.result;
    listAuditLogs({ result, from: startedAt, cursor: cursors[page] })
      .then((r) => {
        if (cancelled) return;
        setItems(r.items);
        setNextCursor(r.nextCursor);
        setError(null);
      })
      .catch((e) => !cancelled && setError(messageOf(e)));
    return () => {
      cancelled = true;
    };
  }, [filter, page, cursors, startedAt]);

  function choose(key: FilterKey) {
    setFilter(key);
    setCursors([undefined]);
    setPage(0);
  }

  function next() {
    if (nextCursor === null) return;
    setCursors((prev) => [...prev.slice(0, page + 1), nextCursor]);
    setPage((p) => p + 1);
  }

  return (
    <main className="page">
      <PageHeader title="처리 기록">
        <Button onClick={() => go({ name: "work" })}>작업으로 돌아가기</Button>
      </PageHeader>
      <section className="card" aria-label="이번 앱 실행 중 처리한 작업">
        <h2 className="card-title">이번 앱 실행 중 처리한 작업</h2>
        <div className="actions" role="group" aria-label="처리 기록 필터" style={{ gap: 7 }}>
          {FILTERS.map((f) =>
            f.key === filter ? (
              <span key={f.key} className="badge" aria-current="true">
                {f.label}
              </span>
            ) : (
              <Button key={f.key} onClick={() => choose(f.key)}>
                {f.label}
              </Button>
            ),
          )}
        </div>
        <Notice message={error} />
        <div className="divider" />
        {items.length === 0 && <p className="empty">이번 실행에서 처리한 작업이 없어요.</p>}
        {items.map((log) => (
          <div key={log.logId}>
            <AuditRow log={log} />
            <div className="divider" style={{ marginTop: 17 }} />
          </div>
        ))}
        <div className="pager">
          <Button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}>
            이전
          </Button>
          <span>
            {page + 1} / {nextCursor === null ? page + 1 : `${page + 2}+`}
          </span>
          <Button onClick={next} disabled={nextCursor === null}>
            다음
          </Button>
        </div>
      </section>
    </main>
  );
}
