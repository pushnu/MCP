import { useRef, useState } from "react";
import { DatePicker, TimePicker } from "./SchedulePickers";
import {
  dateValue,
  formatScheduleTime,
  hasTimeParts,
  parseDate,
  parseTime,
  timeValue
} from "./scheduleSelection";

export interface ScheduleCandidate {
  title: string;
  date: string;
  time: string;
  location: string;
  sourceText: string;
}

export interface ReviewSource {
  id: string;
  kind: "example" | "gmail" | "manual";
  subject: string;
  sender: string;
  excerpt: string;
  schedule?: ScheduleCandidate;
}

interface ReviewProps {
  source: ReviewSource;
  onBack: () => void;
  backLabel: string;
  onSave: (schedule: ScheduleCandidate, operationId: string) => Promise<"local" | "server">;
  onDemo: () => void;
  onViewCandidates: () => void;
}

function formatReviewDate(date: string): string {
  const [year, month, day] = date.split("-");
  return year + "년 " + Number(month) + "월 " + Number(day) + "일";
}

function ScheduleReview({
  source,
  onBack,
  backLabel,
  onSave,
  onDemo,
  onViewCandidates
}: ReviewProps): React.JSX.Element {
  const candidate = source.schedule;
  const manual = source.kind === "manual";
  const [title, setTitle] = useState(candidate?.title ?? source.subject);
  const [selectedDate, setSelectedDate] = useState(() => parseDate(candidate?.date));
  const [selectedStart, setSelectedStart] = useState(() =>
    parseTime(candidate?.time.split("–")[0])
  );
  const [selectedEnd, setSelectedEnd] = useState(() => parseTime(candidate?.time.split("–")[1]));
  const [location, setLocation] = useState(candidate?.location ?? "");
  const [result, setResult] = useState<{
    schedule: ScheduleCandidate;
    action: "local" | "server" | "demo";
  }>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const requests = useRef(new Map<string, string>());
  const saveInProgress = useRef(false);
  const date = dateValue(selectedDate);
  const startTime = timeValue(selectedStart);
  const endTime = timeValue(selectedEnd);
  const timeIncomplete =
    (hasTimeParts(selectedStart) && !startTime) || (hasTimeParts(selectedEnd) && !endTime);
  const timeOutOfOrder = Boolean(startTime && endTime && startTime >= endTime);

  const checks = [
    { title: "일정 제목", ready: !!title.trim(), hint: "제목 입력 필요" },
    { title: "날짜", ready: !!date, hint: "날짜 입력 필요" },
    {
      title: "시작·종료 시간 (선택)",
      ready: !timeIncomplete && !timeOutOfOrder,
      hint: timeIncomplete ? "시간 입력 확인" : "시간 순서 확인",
      label: startTime || endTime ? "확인됨" : "시간 미정"
    }
  ];

  async function finish(action: "save" | "demo"): Promise<void> {
    if (saveInProgress.current) return;
    if (!title.trim() || !date) {
      setError("일정 제목과 날짜를 입력해 주세요.");
      return;
    }
    if (timeIncomplete) {
      setError("선택한 시간의 오전·오후, 시, 분을 모두 입력하거나 시간을 지워 주세요.");
      return;
    }
    if (timeOutOfOrder) {
      setError("종료 시간은 시작 시간보다 늦어야 해요.");
      return;
    }
    const schedule = {
      title: title.trim(),
      date,
      time: startTime || endTime ? startTime + "–" + endTime : "",
      location: location.trim(),
      sourceText: candidate?.sourceText ?? source.excerpt
    };
    setError("");
    if (action === "demo") {
      onDemo();
      setResult({ schedule, action });
      return;
    }

    const key = JSON.stringify(schedule);
    const operationId = requests.current.get(key) ?? crypto.randomUUID();
    requests.current.set(key, operationId);
    saveInProgress.current = true;
    setSaving(true);
    try {
      const destination = await onSave(schedule, operationId);
      setResult({ schedule, action: destination });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "후보를 저장하지 못했어요.");
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <section className="mail-list" aria-labelledby="schedule-source-title">
        <header className="mail-list-header">
          <h1 id="schedule-source-title">
            {manual ? "달력" : source.kind === "gmail" ? "메일 미리보기" : "메일 원문"}
          </h1>
        </header>
        <div className="schedule-source-list workspace-review-source">
          {!manual && (
            <figure className="mail-source">
              <h3>{source.subject}</h3>
              <figcaption>{source.sender}</figcaption>
              <blockquote>{source.excerpt || "표시할 미리보기가 없어요."}</blockquote>
            </figure>
          )}
          <section
            className="workspace-panel schedule-checklist"
            aria-labelledby="schedule-check-title"
          >
            <h2 id="schedule-check-title">저장 전 확인</h2>
            <ul>
              {checks.map(({ title, ready, hint, label }) => (
                <li key={title}>
                  <span>{title}</span>
                  <span
                    className={
                      "activity-status " +
                      (ready ? "activity-status--success" : "activity-status--pending")
                    }
                  >
                    {ready ? (label ?? "확인됨") : hint}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </section>

      <main className="mail-detail" aria-labelledby="review-title">
        <div className="detail-toolbar">
          <span id="review-title">{result ? "처리 결과" : "일정 후보 검토"}</span>
          <span className="date-received">
            {manual
              ? "달력에서 직접 작성"
              : source.kind === "example"
                ? "시연용 메일"
                : "Gmail에서 선택한 메일"}
          </span>
        </div>
        <article className="mail-card">
          <header className="mail-card-header review-header workspace-review-header">
            <h2>
              {result?.action === "demo"
                ? "일정 등록 시연을 마쳤어요"
                : result
                  ? "일정 후보를 저장했어요"
                  : candidate?.title || "일정 직접 작성"}
            </h2>
            <p>
              {result?.action === "demo"
                ? "예시 데이터로 등록 흐름을 확인했어요."
                : result?.action === "server"
                  ? "검토할 후보로 저장했어요. 정식 일정 등록에는 승인이 필요해요."
                  : result
                    ? "앱을 실행하는 동안 후보 목록에서 다시 열어 수정할 수 있어요."
                    : manual
                      ? "날짜와 제목을 확인하고 후보로 저장해요."
                      : "왼쪽 메일을 보면서 일정 내용을 확인하고 저장해요."}
            </p>
          </header>
          {result ? (
            <div className="mail-body review-body">
              <dl className="schedule-fields">
                <div>
                  <dt>제목</dt>
                  <dd>{result.schedule.title}</dd>
                </div>
                <div>
                  <dt>날짜</dt>
                  <dd>
                    <time dateTime={result.schedule.date}>
                      {formatReviewDate(result.schedule.date)}
                    </time>
                  </dd>
                </div>
                <div>
                  <dt>시간</dt>
                  <dd>{formatScheduleTime(result.schedule.time)}</dd>
                </div>
                <div>
                  <dt>장소</dt>
                  <dd>{result.schedule.location || "장소 없음"}</dd>
                </div>
              </dl>
              <p className="registration-status" role="status">
                {result.action === "demo" ? "시연 완료" : "후보 저장 완료"}
              </p>
            </div>
          ) : (
            <div className="mail-body review-body">
              <form
                className="schedule-form"
                id="schedule-editor"
                onSubmit={(event) => {
                  event.preventDefault();
                  const button = (event.nativeEvent as SubmitEvent).submitter;
                  const action =
                    button?.getAttribute("value") === "demo" && source.kind === "example"
                      ? "demo"
                      : "save";
                  void finish(action);
                }}
                onChange={() => setError("")}
              >
                <label>
                  일정 제목
                  <input
                    required
                    value={title}
                    onChange={(event) => setTitle(event.currentTarget.value)}
                  />
                </label>
                <DatePicker value={selectedDate} onChange={setSelectedDate} />
                <div className="schedule-form-times">
                  <TimePicker label="시작 시간" value={selectedStart} onChange={setSelectedStart} />
                  <TimePicker label="종료 시간" value={selectedEnd} onChange={setSelectedEnd} />
                </div>
                <label>
                  장소 (선택)
                  <input
                    value={location}
                    onChange={(event) => setLocation(event.currentTarget.value)}
                  />
                </label>
                {error && (
                  <p className="gmail-status" role="alert">
                    {error}
                  </p>
                )}
              </form>
            </div>
          )}
          <footer className="mail-actions review-actions workspace-review-actions">
            <button type="button" className="secondary-button" onClick={onBack}>
              {backLabel}
            </button>
            {result && result.action !== "demo" && (
              <button type="button" className="primary-button" onClick={onViewCandidates}>
                일정 보기
              </button>
            )}
            {!result && (
              <>
                <button
                  type="submit"
                  value="save"
                  form="schedule-editor"
                  className="primary-button"
                  disabled={saving}
                >
                  일정 후보 저장
                </button>
                {source.kind === "example" && (
                  <button
                    type="submit"
                    value="demo"
                    form="schedule-editor"
                    className="secondary-button"
                  >
                    일정 등록 시연
                  </button>
                )}
              </>
            )}
          </footer>
        </article>
      </main>
    </>
  );
}

export default ScheduleReview;
