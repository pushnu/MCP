import { useState } from "react";
import type { ReviewSource } from "./ScheduleReview";
import { formatScheduleTime } from "./scheduleSelection";
import CalendarMonth from "./CalendarMonth";

export interface ActivityEntry {
  id: number;
  at: string;
  title: string;
  detail: string;
  status: "success" | "error" | "demo";
}

const activityLabels: Record<ActivityEntry["status"], string> = {
  success: "완료",
  error: "실패",
  demo: "시연"
};

const clock = new Intl.DateTimeFormat("ko-KR", {
  hour: "2-digit",
  minute: "2-digit"
});

const entriesPerPage = 20;
const activityFilters = [
  { value: "all", label: "전체" },
  { value: "error", label: "실패" },
  { value: "demo", label: "시연" }
] as const;
type ActivityFilter = (typeof activityFilters)[number]["value"];

function ActivityRows({ entries }: { entries: ActivityEntry[] }): React.JSX.Element {
  return entries.length ? (
    <ul className="activity-list">
      {entries.map((entry) => (
        <li className="activity-row" key={entry.id}>
          <div className="activity-copy">
            <strong>{entry.title}</strong>
            <span>{entry.detail}</span>
          </div>
          <span className={"activity-status activity-status--" + entry.status}>
            {activityLabels[entry.status]}
          </span>
          <time dateTime={entry.at}>{clock.format(new Date(entry.at))}</time>
        </li>
      ))}
    </ul>
  ) : (
    <p className="workspace-description">메일을 검색하거나 일정 후보를 저장하면 여기에 기록돼요.</p>
  );
}

export function ActivityLog({
  entries,
  onBack,
  onViewAll
}: {
  entries: ActivityEntry[];
  onBack?: () => void;
  onViewAll?: () => void;
}): React.JSX.Element {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [page, setPage] = useState(1);

  if (onViewAll) {
    return (
      <section className="workspace-panel" aria-labelledby="recent-activity-title">
        <div className="workspace-panel-heading">
          <h2 id="recent-activity-title">최근 처리 기록</h2>
          <button className="text-button" type="button" onClick={onViewAll}>
            전체 보기
          </button>
        </div>
        <ActivityRows entries={entries} />
      </section>
    );
  }

  const filtered = filter === "all" ? entries : entries.filter((entry) => entry.status === filter);
  const lastPage = Math.max(1, Math.ceil(filtered.length / entriesPerPage));
  const currentPage = Math.min(page, lastPage);
  const pageStart = (currentPage - 1) * entriesPerPage;

  return (
    <main className="settings-page" aria-labelledby="activity-title">
      <header className="settings-header">
        <h1 id="activity-title">처리 기록</h1>
        <button type="button" className="secondary-button" onClick={onBack}>
          작업으로 돌아가기
        </button>
      </header>
      <section className="workspace-panel">
        <div className="workspace-panel-heading activity-controls">
          <h2>이번 앱 실행 중 처리한 작업</h2>
          <div role="group" aria-label="처리 기록 필터">
            {activityFilters.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className="secondary-button"
                aria-pressed={filter === value}
                onClick={() => {
                  setFilter(value);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {filter !== "all" && filtered.length === 0 ? (
          <p className="workspace-description">이번 앱 실행에 해당하는 처리 기록이 없어요.</p>
        ) : (
          <ActivityRows entries={filtered.slice(pageStart, pageStart + entriesPerPage)} />
        )}
        {lastPage > 1 && (
          <nav className="activity-pagination" aria-label="처리 기록 페이지">
            <button
              type="button"
              className="secondary-button"
              disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
            >
              이전
            </button>
            <span aria-live="polite">
              {currentPage} / {lastPage} 페이지
            </span>
            <button
              type="button"
              className="secondary-button"
              disabled={currentPage === lastPage}
              onClick={() => setPage(currentPage + 1)}
            >
              다음
            </button>
          </nav>
        )}
      </section>
    </main>
  );
}

export function CandidateList({
  candidates,
  calendarDate,
  onCalendarDate,
  onCreate,
  onOpen,
  onRemove,
  onBack
}: {
  candidates: ReviewSource[];
  calendarDate: Date;
  onCalendarDate: (date: Date) => void;
  onCreate: (date: string) => void;
  onOpen: (source: ReviewSource) => void;
  onRemove: (source: ReviewSource) => void;
  onBack: () => void;
}): React.JSX.Element {
  const [removingId, setRemovingId] = useState<string | null>(null);

  return (
    <main className="settings-page" aria-labelledby="candidates-title">
      <header className="settings-header">
        <h1 id="candidates-title">일정</h1>
        <button type="button" className="secondary-button" onClick={onBack}>
          메일로 돌아가기
        </button>
      </header>
      <CalendarMonth
        month={calendarDate}
        onMonth={onCalendarDate}
        drafts={candidates}
        onCreate={onCreate}
        onOpen={onOpen}
      />
      <section className="workspace-panel">
        <h2>이번 앱 실행 중 저장한 후보</h2>
        {candidates.length ? (
          <ul className="candidate-saved-list">
            {candidates.map((item) => (
              <li key={item.id} className="candidate-saved">
                <div>
                  <h3>{item.schedule?.title}</h3>
                  <p>
                    {item.schedule?.date} · {formatScheduleTime(item.schedule?.time)}
                    {item.schedule?.location ? " · " + item.schedule.location : ""}
                  </p>
                  <p>
                    {item.kind === "manual"
                      ? "달력에서 직접 작성"
                      : (item.kind === "gmail" ? "Gmail" : "시연 메일") + " · " + item.subject}
                  </p>
                </div>
                <div className="candidate-actions">
                  {removingId === item.id ? (
                    <>
                      <p role="status">이 일정 후보를 삭제할까요?</p>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => setRemovingId(null)}
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        className="secondary-button remove-button"
                        onClick={() => {
                          onRemove(item);
                          setRemovingId(null);
                        }}
                      >
                        삭제 확인
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => onOpen(item)}
                      >
                        열고 수정
                      </button>
                      <button
                        type="button"
                        className="secondary-button remove-button"
                        onClick={() => setRemovingId(item.id)}
                      >
                        삭제
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="candidate-empty">
            <p className="workspace-description">
              메일을 선택하고 일정 후보를 저장하면 다시 열어 수정할 수 있어요.
            </p>
            <button type="button" className="primary-button" onClick={onBack}>
              메일에서 후보 만들기
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
