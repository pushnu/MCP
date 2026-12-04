import { useEffect, useMemo, useState } from "react";
import type {
  CalendarEvent,
  CalendarRange,
  ImportedCalendarCandidate
} from "../../../shared/calendar";
import type { ReviewSource } from "./ScheduleReview";
import { formatScheduleTime, twoDigits } from "./scheduleSelection";

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const monthLabel = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long" });
const dayLabel = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "long",
  day: "numeric"
});
const clock = new Intl.DateTimeFormat("ko-KR", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const errors: Record<string, string> = {
  BACKEND_NOT_CONFIGURED:
    "팀 백엔드를 연결하면 저장된 일정과 Google Calendar 일정을 불러올 수 있어요.",
  BACKEND_UNAVAILABLE:
    "팀 백엔드를 연결하면 저장된 일정과 Google Calendar 일정을 불러올 수 있어요.",
  VAULT_LOCKED: "보관함을 잠금 해제한 뒤 일정을 불러와 주세요.",
  NOT_FOUND: "현재 로컬 서버에서는 Google 일정 가져오기를 사용할 수 없어요.",
  GOOGLE_NOT_CONNECTED: "팀 백엔드에서 Google Calendar 계정을 연결해 주세요.",
  GOOGLE_AUTH_EXPIRED: "Google Calendar 계정을 다시 연결해 주세요.",
  GOOGLE_SCOPE_NOT_GRANTED: "Google Calendar 읽기 권한을 허용해 주세요.",
  RATE_LIMITED: "요청이 많아요. 잠시 뒤 다시 시도해 주세요."
};

function calendarDate(date: Date): string {
  return (
    date.getFullYear() + "-" + twoDigits(date.getMonth() + 1) + "-" + twoDigits(date.getDate())
  );
}

function eventDay(value: string): string {
  return value.length === 10 ? value : calendarDate(new Date(value));
}

function monthDays(month: Date): { days: Date[]; range: CalendarRange } {
  const year = month.getFullYear();
  const index = month.getMonth();
  const offset = new Date(year, index, 1).getDay();
  const count = Math.ceil((offset + new Date(year, index + 1, 0).getDate()) / 7) * 7;
  const days = Array.from({ length: count }, (_, i) => new Date(year, index, 1 - offset + i));
  return {
    days,
    range: {
      start: days[0].toISOString(),
      end: new Date(year, index, 1 - offset + count).toISOString()
    }
  };
}

type Entry = CalendarEvent | ImportedCalendarCandidate;

function occursOn(entry: Entry, day: Date, key: string): boolean {
  if (!entry.start) return "date" in entry && entry.date === key;
  if (!entry.end) return eventDay(entry.start) === key;
  if (entry.allDay) return eventDay(entry.start) <= key && key < eventDay(entry.end);
  const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  return Date.parse(entry.start) < +next && Date.parse(entry.end) > +day;
}

function entryTime(entry: Entry): string {
  if (entry.allDay) return "종일";
  if ("candidateId" in entry && !entry.start) {
    return formatScheduleTime(
      entry.startTime || entry.endTime ? (entry.startTime ?? "") + "–" + (entry.endTime ?? "") : ""
    );
  }
  if (!entry.start) return "시간 미정";
  const date = new Date(entry.start);
  return Number.isNaN(+date) ? "시간 미정" : clock.format(date);
}

function candidateSource(candidate: ImportedCalendarCandidate): string {
  if (candidate.origin.type === "GOOGLE_CALENDAR") return "검토 대기 · Google Calendar";
  if (candidate.origin.type === "MANUAL") return "검토 대기 · 직접 작성";
  return "검토 대기";
}

const empty = { events: [], candidates: [] };
const loadFailure = "일정을 불러오지 못했어요. 다시 시도해 주세요.";

export default function CalendarMonth({
  month,
  onMonth,
  drafts,
  onCreate,
  onOpen
}: {
  month: Date;
  onMonth: (value: Date) => void;
  drafts: ReviewSource[];
  onCreate: (date: string) => void;
  onOpen: (source: ReviewSource) => void;
}): React.JSX.Element {
  const { days, range } = useMemo(() => monthDays(month), [month]);
  const api = window.api?.calendar;
  const [refresh, setRefresh] = useState(0);
  const rangeKey = range.start + ":" + refresh;
  const [loaded, setLoaded] = useState<{
    key: string;
    events: CalendarEvent[];
    candidates: ImportedCalendarCandidate[];
    unavailable?: ("events" | "candidates")[];
    error?: string;
  }>();
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState<"status" | "alert">("status");
  const [details, setDetails] = useState<{
    day: string;
    entries: Entry[];
    drafts: ReviewSource[];
  }>();
  const current = loaded?.key === rangeKey ? loaded : undefined;
  const { events, candidates } = current ?? empty;
  const unavailable = current?.unavailable ?? [];
  const missing = unavailable.map((entry) => (entry === "events" ? "등록 일정" : "일정 후보"));
  const today = new Date();

  useEffect(() => {
    if (!api) return;
    let active = true;
    void api.list(range).then(
      (result) => {
        if (!active) return;
        if (result.status === "ok") setLoaded({ key: rangeKey, ...result.data });
        else setLoaded({ key: rangeKey, ...empty, error: result.code });
      },
      () => {
        if (active) setLoaded({ key: rangeKey, ...empty, error: "CALENDAR_REQUEST_FAILED" });
      }
    );
    return () => {
      active = false;
    };
  }, [api, range, rangeKey]);

  function moveMonth(value: Date): void {
    setDetails(undefined);
    setMessage("");
    onMonth(value);
  }

  async function importGoogle(): Promise<void> {
    if (!api || importing) return;
    setImporting(true);
    setMessage("");
    try {
      const result = await api.importGoogle(range);
      if (result.status === "ok") {
        const {
          createdCandidates,
          updatedCandidates,
          skippedDuplicates,
          errors: skipped
        } = result.data;
        setMessageType("status");
        setMessage(
          "Google Calendar에서 새 후보 " +
            createdCandidates +
            "개, 변경 " +
            updatedCandidates +
            "개를 가져왔어요. 중복 " +
            skippedDuplicates +
            "개" +
            (skipped.length ? " · 확인하지 못한 일정 " + skipped.length + "개" : "")
        );
        setRefresh((i) => i + 1);
      } else {
        setMessageType("alert");
        setMessage(errors[result.code] ?? "Google Calendar 일정을 가져오지 못했어요.");
      }
    } catch {
      setMessageType("alert");
      setMessage("Google Calendar 일정을 가져오지 못했어요.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="workspace-panel calendar-panel" aria-labelledby="calendar-month-title">
      <header className="calendar-toolbar">
        <div className="document-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={importing}
            onClick={() => moveMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
          >
            이전 달
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={importing}
            onClick={() => moveMonth(today)}
          >
            오늘
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={importing}
            onClick={() => moveMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
          >
            다음 달
          </button>
        </div>
        <h2 id="calendar-month-title" aria-live="polite">
          {monthLabel.format(month)}
        </h2>
        <button
          type="button"
          className="secondary-button"
          disabled={!api || !current || importing || Boolean(current.error)}
          onClick={() => void importGoogle()}
        >
          {importing ? "가져오는 중…" : "Google Calendar 가져오기"}
        </button>
      </header>

      <p className="calendar-legend">
        <span className="calendar-event">등록 일정</span>
        <span className="calendar-candidate">검토 대기</span>
        <span className="calendar-draft">이번 실행의 초안</span>
      </p>
      {api && !current && (
        <p className="workspace-description" role="status">
          일정을 불러오는 중이에요.
        </p>
      )}
      {(!api || current?.error) && (
        <div className="calendar-toolbar">
          <p className="workspace-description" role="status">
            {errors[current?.error ?? "BACKEND_UNAVAILABLE"] ?? loadFailure}
          </p>
          {api && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => setRefresh((i) => i + 1)}
            >
              다시 불러오기
            </button>
          )}
        </div>
      )}
      {missing.length > 0 && (
        <p className="workspace-description" role="status">
          현재 로컬 서버에서는 {missing.join("·")} 조회를 사용할 수 없어요.
        </p>
      )}
      {message && (
        <p className="workspace-description" role={messageType}>
          {message}
        </p>
      )}

      <div className="calendar-grid" aria-label={monthLabel.format(month) + " 달력"}>
        {weekdays.map((weekday) => (
          <div key={weekday} className="calendar-weekday">
            {weekday}
          </div>
        ))}
        {days.map((day) => {
          const key = calendarDate(day);
          const entries = [...events, ...candidates].filter((entry) => occursOn(entry, day, key));
          const dayDrafts = drafts.filter((draft) => draft.schedule?.date === key);
          const count = entries.length + dayDrafts.length;
          const creatable =
            day.getFullYear() >= today.getFullYear() &&
            day.getFullYear() < today.getFullYear() + 10;
          return (
            <div
              key={key}
              className={
                "calendar-cell" + (day.getMonth() === month.getMonth() ? "" : " calendar-outside")
              }
            >
              <button
                type="button"
                className="calendar-day-button"
                aria-label={dayLabel.format(day) + " 새 일정"}
                aria-current={key === calendarDate(today) ? "date" : undefined}
                disabled={!creatable}
                onClick={() => onCreate(key)}
              >
                {day.getDate()}
              </button>
              {entries.slice(0, 2).map((entry) =>
                "eventId" in entry ? (
                  <span className="calendar-event" key={entry.eventId}>
                    {entry.title}
                  </span>
                ) : (
                  <span
                    className="calendar-candidate calendar-candidate-entry"
                    key={entry.candidateId}
                  >
                    <span className="calendar-candidate-title" title={entry.title}>
                      {entry.title}
                    </span>
                    <span className="calendar-candidate-status">검토 대기</span>
                  </span>
                )
              )}
              {dayDrafts.slice(0, Math.max(0, 2 - entries.length)).map((draft) => (
                <span className="calendar-draft" key={draft.id}>
                  {draft.schedule?.title}
                </span>
              ))}
              {count > 0 && (
                <button
                  type="button"
                  className="text-button calendar-detail-button"
                  aria-label={dayLabel.format(day) + " 일정 " + count + "개 보기"}
                  onClick={() =>
                    setDetails({ day: dayLabel.format(day), entries, drafts: dayDrafts })
                  }
                >
                  {count > 2 ? "+" + (count - 2) + "개 더 보기" : "일정 보기"}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {details && (
        <section className="calendar-day-details" aria-label={details.day + " 일정"}>
          <div className="calendar-toolbar">
            <h3>{details.day}</h3>
            <button type="button" className="text-button" onClick={() => setDetails(undefined)}>
              닫기
            </button>
          </div>
          <ul>
            {details.entries.map((entry) => {
              const saved = "eventId" in entry;
              return (
                <li key={saved ? entry.eventId : entry.candidateId}>
                  <strong>{entry.title}</strong> · {entryTime(entry)} ·{" "}
                  {saved ? "등록 일정" : candidateSource(entry)}
                  {entry.location && <span> · {entry.location}</span>}
                  {saved && entry.description && <p>{entry.description}</p>}
                </li>
              );
            })}
            {details.drafts.map((draft) => (
              <li key={draft.id}>
                <strong>{draft.schedule?.title}</strong> ·{" "}
                {formatScheduleTime(draft.schedule?.time)} · 이번 실행의 초안
                <button type="button" className="text-button" onClick={() => onOpen(draft)}>
                  열고 수정
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {candidates.length > 0 && (
        <section className="calendar-day-details" aria-labelledby="backend-candidates-title">
          <h3 id="backend-candidates-title">검토 대기 일정</h3>
          <ul>
            {candidates.map((candidate) => (
              <li key={candidate.candidateId}>
                <strong>{candidate.title}</strong> ·{" "}
                {candidate.date ?? (candidate.start ? eventDay(candidate.start) : "날짜 미정")}
                {" · "}
                {entryTime(candidate)} · {candidateSource(candidate)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
