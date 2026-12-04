import { useEffect, useRef, useState } from "react";
import type { GmailMessage } from "../../shared/gmail";
import type { GoogleService, GoogleStatus } from "../../shared/google";
import Settings from "./components/Settings";
import { useBackendStatus } from "./components/useBackendStatus";
import Documents from "./components/Documents";
import Attachments from "./components/Attachments";
import ScheduleReview, {
  type ReviewSource,
  type ScheduleCandidate
} from "./components/ScheduleReview";
import { CandidateList, ActivityLog, type ActivityEntry } from "./components/WorkspacePages";
import workIcon from "./assets/roby/work.svg";
import calendarIcon from "./assets/roby/calendar.svg";
import folderIcon from "./assets/roby/folder.svg";
import settingsIcon from "./assets/roby/settings.svg";
import searchIcon from "./assets/roby/search.svg";
import findScheduleIcon from "./assets/roby/find-schedule.svg";

interface Mail {
  id: string;
  subject: string;
  sender: string;
  address: string;
  receivedDate: string;
  recipient?: string;
  summary: string;
  paragraphs: string[];
  schedule?: ScheduleCandidate;
}

const trainingScheduleSource =
  "12월 5일 오후 2시부터 5시까지 교육센터 2층에서 직무교육이 열립니다.";

const mails: Mail[] = [
  {
    id: "training",
    subject: "직무교육 참가 안내",
    sender: "하늘교육센터",
    address: "training@haneul.example",
    receivedDate: "2026-11-22",
    summary: "12월 5일 직무교육 일정을 안내드립니다.",
    paragraphs: [
      "안녕하세요. 하늘교육센터입니다.",
      trainingScheduleSource,
      "참가를 희망하시는 분은 교육 시작 10분 전까지 도착해 주세요.\n원활한 교육 진행을 위해 필기 도구를 준비해 주시기 바랍니다.",
      "감사합니다.\n하늘교육센터 드림"
    ],
    schedule: {
      title: "직무교육",
      date: "2026-12-05",
      time: "14:00–17:00",
      location: "교육센터 2층",
      sourceText: trainingScheduleSource
    }
  },
  {
    id: "meeting",
    subject: "프로젝트 회의 일정 안내",
    sender: "한빛기획팀",
    address: "planning@hanbit.example",
    receivedDate: "2026-11-21",
    summary: "다음 주 프로젝트 회의 일정을 공유합니다.",
    paragraphs: [
      "안녕하세요. 한빛기획팀입니다.",
      "회의 시각과 장소는 확정되는 대로 다시 안내드리겠습니다."
    ]
  },
  {
    id: "workshop",
    subject: "12월 워크숍 사전 안내",
    sender: "새봄운영팀",
    address: "events@saebom.example",
    receivedDate: "2026-11-20",
    summary: "워크숍 참가에 필요한 내용을 확인해 주세요.",
    paragraphs: ["안녕하세요. 새봄운영팀입니다.", "워크숍에 참석할 분은 필기 도구를 준비해 주세요."]
  }
];

function toMail(message: GmailMessage): Mail {
  const sender = /^(.*?)\s*<([^<>]+)>$/.exec(message.from);
  return {
    id: message.id,
    subject: message.subject,
    sender: sender?.[1].trim().replace(/^"|"$/g, "") || sender?.[2] || message.from,
    address: sender?.[1].trim() ? sender[2] : "",
    recipient: message.to,
    receivedDate: message.receivedAt
      ? new Date(message.receivedAt).toLocaleDateString("sv-SE")
      : "",
    summary: message.snippet,
    paragraphs: message.snippet ? [message.snippet] : []
  };
}

function formatDate(date: string): string {
  return date.replaceAll("-", ".");
}

function Icon({ src }: { src: string }): React.JSX.Element {
  return (
    <span className="icon" aria-hidden="true">
      <img alt="" src={src} />
    </span>
  );
}

interface GmailPage {
  mails: Mail[];
  query: string;
  nextPageToken: string | null;
  label: string;
  unavailable: number;
}

type WorkspacePage = "work" | "candidates" | "history" | "settings" | "documents";

function App(): React.JSX.Element {
  const [query, setQuery] = useState("");
  const [attachmentOnly, setAttachmentOnly] = useState(false);
  const [statusFailed, setStatusFailed] = useState(false);
  const [selectedId, setSelectedId] = useState(mails[0].id);
  const [reviewMail, setReviewMail] = useState<ReviewSource | null>(null);
  const [calendarDate, setCalendarDate] = useState(() => new Date());
  const [candidates, setCandidates] = useState<ReviewSource[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const nextActivityId = useRef(0);
  const [gmailPage, setGmailPage] = useState<GmailPage | null>(null);
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus | null>(null);
  const [pendingService, setPendingService] = useState<GoogleService | null>(null);
  const [googleError, setGoogleError] = useState("");
  const [page, setPage] = useState<WorkspacePage>("work");
  const requestRunning = useRef(false);
  const backendStatus = useBackendStatus();
  const googleAvailable = Boolean(window.api?.google && window.api?.gmail);
  const gmailConnected = googleStatus?.gmail.status === "connected";
  const showGmail = gmailConnected || gmailPage !== null;
  const activeQuery = gmailPage?.query ?? "";

  useEffect(() => {
    let active = true;
    if (googleAvailable) {
      void window.api.google.status().then(
        (status) => {
          if (active && !requestRunning.current) setGoogleStatus(status);
        },
        () => {
          if (active) setStatusFailed(true);
        }
      );
    }
    return () => {
      active = false;
    };
  }, [googleAvailable]);

  function record(
    title: string,
    detail: string,
    status: ActivityEntry["status"] = "success"
  ): void {
    const entry = {
      id: nextActivityId.current++,
      at: new Date().toISOString(),
      title,
      detail,
      status
    };
    setActivity((previous) => [entry, ...previous]);
  }

  function openPage(nextPage: WorkspacePage): void {
    setPage(nextPage);
    setReviewMail(null);
    setGoogleError("");
  }

  function openMailReview(mail: Mail): void {
    const kind = showGmail ? "gmail" : "example";
    const id = kind + ":" + mail.id;
    const existing = candidates.find((source) => source.id === id);
    setReviewMail(
      existing ?? {
        id,
        kind,
        subject: mail.subject,
        sender: mail.sender,
        excerpt: mail.schedule?.sourceText ?? mail.paragraphs.join("\n\n"),
        schedule: mail.schedule
      }
    );
  }

  function saveCandidate(source: ReviewSource, schedule: ScheduleCandidate): void {
    setCandidates((previous) => [
      { ...source, schedule },
      ...previous.filter((candidate) => candidate.id !== source.id)
    ]);
    record("일정 후보 저장", "이번 실행의 일정 후보 목록에 저장했어요.");
  }

  async function saveReviewedCandidate(
    source: ReviewSource,
    schedule: ScheduleCandidate,
    operationId: string
  ): Promise<"local" | "server"> {
    const api = window.api?.calendar;
    if (source.kind === "manual" && api?.createCandidate) {
      const [startTime, endTime] = schedule.time.split("–");
      const response = await api.createCandidate({
        title: schedule.title,
        kind: "EVENT",
        date: schedule.date,
        startTime: startTime || null,
        endTime: endTime || null,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        allDay: false,
        location: schedule.location || null,
        description: null,
        operationId
      });
      if (response.status === "ok") {
        setCandidates((previous) => previous.filter((candidate) => candidate.id !== source.id));
        record("일정 후보 저장", "직접 작성한 일정을 검토할 후보로 저장했어요.");
        return "server";
      }
      if (response.code !== "BACKEND_NOT_CONFIGURED") {
        const messages: Record<string, string> = {
          VAULT_LOCKED: "보관함 잠금을 해제한 뒤 다시 저장해 주세요.",
          CALLER_NOT_ALLOWED: "RObY 앱 화면에서 후보를 저장해 주세요.",
          VALIDATION_ERROR: "입력한 날짜와 시간을 확인해 주세요.",
          NOT_FOUND: "팀 백엔드에서 일정 후보 직접 저장 기능을 아직 사용할 수 없어요.",
          BACKEND_UNAVAILABLE: "팀 백엔드 연결을 확인한 뒤 다시 저장해 주세요."
        };
        throw new Error(messages[response.code] ?? "후보를 저장하지 못했어요. 다시 시도해 주세요.");
      }
    }
    saveCandidate(source, schedule);
    return "local";
  }

  function openManualDraft(date: string): void {
    setReviewMail({
      id: "manual:" + crypto.randomUUID(),
      kind: "manual",
      subject: "새 일정",
      sender: "",
      excerpt: "",
      schedule: { title: "", date, time: "", location: "", sourceText: "" }
    });
  }

  function removeCandidate(source: ReviewSource): void {
    setCandidates((previous) => previous.filter((candidate) => candidate.id !== source.id));
    record("일정 후보 삭제", source.schedule?.title ?? source.subject);
  }

  async function runGoogle(service: GoogleService, action: () => Promise<void>): Promise<void> {
    if (requestRunning.current) return;
    requestRunning.current = true;
    setPendingService(service);
    setGoogleError("");
    try {
      await action();
    } catch {
      setGoogleError("요청을 처리하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setPendingService(null);
      requestRunning.current = false;
    }
  }

  async function readGmailPage(search: string, pageToken?: string, label = search): Promise<void> {
    const result = await window.api.gmail.load({ query: search, pageToken });
    if (result.status === "ok") {
      const received = result.messages.map(toMail);
      setGmailPage((previous) => {
        const existing = pageToken && previous?.query === search ? previous.mails : [];
        const byId = new Map([...existing, ...received].map((mail) => [mail.id, mail]));
        return {
          mails: [...byId.values()],
          query: search,
          nextPageToken: result.nextPageToken,
          label,
          unavailable:
            (pageToken && previous?.query === search ? previous.unavailable : 0) +
            result.unavailable
        };
      });
      if (!pageToken) setSelectedId("");
      record(search ? "Gmail 검색" : "최근 메일 조회", "가져온 메일 " + received.length + "개");
    } else if (result.status === "error" || result.status === "auth-required") {
      setGoogleError(result.message);
      record("Gmail 조회", result.message, "error");
    }
    setGoogleStatus(await window.api.google.status());
  }

  function loadGmail(search = "", pageToken?: string, label = search): void {
    void runGoogle("gmail", () => readGmailPage(search, pageToken, label));
  }

  function connectGoogle(service: GoogleService, showInbox = false): void {
    if (!googleAvailable) return;
    void runGoogle(service, async () => {
      const result = await window.api.google.connect(service);
      setGoogleStatus(await window.api.google.status());
      const serviceName = service === "gmail" ? "Gmail" : "Google Calendar";
      if (result.status === "error") {
        setGoogleError(result.message);
        record(serviceName + " 연결", result.message, "error");
      }
      if (result.status === "ok") record(serviceName + " 연결", "읽기 연결을 확인했어요.");
      if (result.status === "ok" && service === "gmail") {
        setGmailPage(null);
        setAttachmentOnly(false);
        setQuery("");
        setSelectedId("");
        if (showInbox) await readGmailPage("");
      }
    });
  }

  function disconnectGoogle(service: GoogleService): void {
    void runGoogle(service, async () => {
      const disconnected = await window.api.google.disconnect(service);
      if (!disconnected) {
        setGoogleError("연결을 해제하지 못했어요. 다시 시도해 주세요.");
        return;
      }
      setGoogleStatus(await window.api.google.status());
      record(
        service === "gmail" ? "Gmail 연결 해제" : "Google Calendar 연결 해제",
        "RObY에서 서비스를 해제했어요."
      );
      if (service === "gmail") {
        setGmailPage(null);
        setAttachmentOnly(false);
        setSelectedId(mails[0].id);
        setQuery("");
      }
    });
  }

  function checkGoogleStatus(): void {
    if (!googleAvailable || requestRunning.current) return;
    setStatusFailed(false);
    void window.api.google.status().then(setGoogleStatus, () => setStatusFailed(true));
  }

  function openSettings(): void {
    openPage("settings");
    checkGoogleStatus();
  }

  function searchGmail(filter = attachmentOnly): void {
    const terms = query.trim();
    const search = [terms, filter ? "has:attachment" : ""].filter(Boolean).join(" ");
    const label = [terms, filter ? "첨부파일 있음" : ""].filter(Boolean).join(" · ");
    loadGmail(search, undefined, label);
  }

  function recentGmail(): void {
    setQuery("");
    setAttachmentOnly(false);
    loadGmail();
  }

  const sampleSearch = query.trim().toLocaleLowerCase("ko");
  const visibleMails = showGmail
    ? (gmailPage?.mails ?? [])
    : mails.filter((mail) =>
        [mail.subject, mail.sender, mail.summary, ...mail.paragraphs].some((value) =>
          value.toLocaleLowerCase("ko").includes(sampleSearch)
        )
      );
  const selectedMail = visibleMails.find((mail) => mail.id === selectedId) ?? visibleMails[0];
  const emptyMessage =
    pendingService === "gmail"
      ? "Gmail에서 메일을 불러오는 중이에요."
      : !showGmail || activeQuery
        ? "검색 조건에 맞는 메일이 없어요."
        : gmailPage
          ? "받은편지함에 메일이 없어요."
          : "검색하거나 최근 메일을 불러와 주세요.";

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <div className="brand">
          <strong>RObY</strong>
          <span>로비</span>
        </div>
        <nav aria-label="주 메뉴" className="navigation">
          <button
            type="button"
            className={"nav-item nav-button" + (page === "work" ? " nav-item--current" : "")}
            aria-current={page === "work" ? "page" : undefined}
            onClick={() => openPage("work")}
          >
            <Icon src={workIcon} /> 작업
          </button>
          <button
            type="button"
            className={"nav-item nav-button" + (page === "candidates" ? " nav-item--current" : "")}
            aria-current={page === "candidates" ? "page" : undefined}
            onClick={() => openPage("candidates")}
          >
            <Icon src={calendarIcon} /> 일정
          </button>
          <button
            type="button"
            className={"nav-item nav-button" + (page === "documents" ? " nav-item--current" : "")}
            aria-current={page === "documents" ? "page" : undefined}
            onClick={() => openPage("documents")}
          >
            <Icon src={folderIcon} /> 내 자료
          </button>
          <button
            type="button"
            className={"nav-item nav-button" + (page === "history" ? " nav-item--current" : "")}
            aria-current={page === "history" ? "page" : undefined}
            onClick={() => openPage("history")}
          >
            <span className="icon" aria-hidden="true">
              <span className="history-icon" />
            </span>
            처리 기록
          </button>
        </nav>
        <button
          type="button"
          className={
            "nav-item nav-button nav-settings" + (page === "settings" ? " nav-item--current" : "")
          }
          aria-current={page === "settings" ? "page" : undefined}
          onClick={openSettings}
        >
          <Icon src={settingsIcon} /> 설정
        </button>
      </aside>

      {page === "settings" ? (
        <Settings
          backendStatus={backendStatus}
          status={googleStatus}
          available={googleAvailable}
          statusFailed={statusFailed}
          onRetry={checkGoogleStatus}
          pendingService={pendingService}
          error={googleError}
          onConnect={connectGoogle}
          onDisconnect={disconnectGoogle}
          onBack={() => openPage("work")}
        />
      ) : page === "documents" ? (
        <Documents
          onAdded={(count) => record("자료 추가", "이 PC에 파일 " + count + "개를 보관했어요.")}
        />
      ) : reviewMail ? (
        <ScheduleReview
          key={reviewMail.id}
          source={reviewMail}
          onBack={() => setReviewMail(null)}
          backLabel={page === "candidates" ? "일정으로 돌아가기" : "메일로 돌아가기"}
          onSave={(schedule, operationId) =>
            saveReviewedCandidate(reviewMail, schedule, operationId)
          }
          onDemo={() =>
            record("일정 등록 시연", "예시 일정의 검토와 등록 과정을 확인했어요.", "demo")
          }
          onViewCandidates={() => openPage("candidates")}
        />
      ) : page === "candidates" ? (
        <CandidateList
          candidates={candidates}
          calendarDate={calendarDate}
          onCalendarDate={setCalendarDate}
          onCreate={openManualDraft}
          onOpen={setReviewMail}
          onRemove={removeCandidate}
          onBack={() => openPage("work")}
        />
      ) : page === "history" ? (
        <ActivityLog entries={activity} onBack={() => openPage("work")} />
      ) : (
        <>
          <section className="mail-list" aria-labelledby="mail-title">
            <header className="mail-list-header">
              <div className="inbox-heading">
                <h1 id="mail-title">{showGmail ? "Gmail" : "메일"}</h1>
                <button
                  className="inbox-action"
                  type="button"
                  disabled={!googleAvailable || pendingService !== null}
                  onClick={() => {
                    if (gmailConnected) recentGmail();
                    else connectGoogle("gmail", true);
                  }}
                >
                  {gmailConnected ? "최근 메일" : showGmail ? "다시 연결" : "Gmail 연결"}
                </button>
              </div>
              {!googleAvailable && (
                <p className="desktop-note">
                  브라우저 미리보기에서는 예시 메일만 볼 수 있어요. Gmail은 별도 RObY 창에서 연결해
                  주세요.
                </p>
              )}
              <form
                className="mail-search-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (gmailConnected && pendingService === null) searchGmail();
                }}
              >
                <label className="mail-search">
                  <Icon src={searchIcon} />
                  <input
                    type="search"
                    spellCheck={false}
                    aria-label="메일 검색"
                    placeholder={showGmail ? "제목, 보낸 사람, 기간" : "예시 메일 검색"}
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                  />
                </label>
                {showGmail && (
                  <button
                    type="submit"
                    className="primary-button mail-search-submit"
                    disabled={!gmailConnected || pendingService !== null}
                  >
                    검색
                  </button>
                )}
              </form>
              {showGmail && (
                <div className="mail-find-actions mail-find-actions--header" aria-label="검색 필터">
                  <button
                    type="button"
                    className="secondary-button attachment-filter"
                    aria-pressed={attachmentOnly}
                    disabled={!gmailConnected || pendingService !== null}
                    onClick={() => {
                      setAttachmentOnly(!attachmentOnly);
                      searchGmail(!attachmentOnly);
                    }}
                  >
                    첨부파일 있는 메일
                  </button>
                </div>
              )}
              <div className="mail-list-context" role="status">
                {activeQuery ? (
                  <p className="search-scope">Gmail 검색 결과 · {gmailPage?.label}</p>
                ) : (
                  <p>{showGmail ? "받은편지함 최근 메일" : "시연용 메일"}</p>
                )}
                <span className="mail-count">{visibleMails.length}개</span>
              </div>
              {!!gmailPage?.unavailable && (
                <p className="desktop-note">
                  메일 {gmailPage.unavailable}개의 미리보기를 가져오지 못했어요.
                </p>
              )}
              {googleError && (
                <p className="gmail-status" role="alert">
                  {googleError}
                </p>
              )}
            </header>
            <ul className="mail-items">
              {visibleMails.map((mail) => (
                <li key={mail.id}>
                  <button
                    type="button"
                    className="mail-item"
                    aria-pressed={selectedMail?.id === mail.id}
                    onClick={() => setSelectedId(mail.id)}
                  >
                    <strong>{mail.subject}</strong>
                    <span className="mail-item-info">
                      <span>{mail.sender}</span>
                      {mail.receivedDate && (
                        <time dateTime={mail.receivedDate}>{formatDate(mail.receivedDate)}</time>
                      )}
                    </span>
                    <span className="mail-summary">{mail.summary}</span>
                  </button>
                </li>
              ))}
              {visibleMails.length === 0 && <li className="no-results">{emptyMessage}</li>}
              {activeQuery && gmailPage?.nextPageToken && (
                <li>
                  <button
                    type="button"
                    className="secondary-button more-mail"
                    disabled={!gmailConnected || pendingService !== null}
                    onClick={() =>
                      loadGmail(activeQuery, gmailPage.nextPageToken ?? undefined, gmailPage.label)
                    }
                  >
                    검색 결과 더 보기
                  </button>
                </li>
              )}
            </ul>
          </section>

          <main className="mail-detail workspace-mail-detail" aria-labelledby="detail-title">
            <div className="detail-toolbar">
              <span id="detail-title">{showGmail ? "메일 미리보기" : "메일 상세"}</span>
              {selectedMail?.receivedDate && (
                <span className="date-received">
                  받은 날짜{" "}
                  <time dateTime={selectedMail.receivedDate}>
                    {formatDate(selectedMail.receivedDate)}
                  </time>
                </span>
              )}
            </div>
            {selectedMail ? (
              <article className="mail-card workspace-mail-card">
                <header className="mail-card-header">
                  <h2>{selectedMail.subject}</h2>
                  <dl className="mail-addresses">
                    <div>
                      <dt>보낸 사람</dt>
                      <dd>
                        {selectedMail.sender}
                        {selectedMail.address && <> &lt;{selectedMail.address}&gt;</>}
                      </dd>
                    </div>
                    {(!showGmail || selectedMail.recipient) && (
                      <div>
                        <dt>받는 사람</dt>
                        <dd>{selectedMail.recipient ?? "나 <roby.user@example.com>"}</dd>
                      </div>
                    )}
                  </dl>
                </header>
                <div className="mail-body">
                  {selectedMail.paragraphs.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                  {showGmail && !selectedMail.summary && <p>표시할 미리보기가 없어요.</p>}
                </div>
                {showGmail && gmailConnected && (
                  <Attachments key={selectedMail.id} messageId={selectedMail.id} />
                )}
              </article>
            ) : (
              <div className="mail-card mail-empty">{emptyMessage}</div>
            )}
            {selectedMail && (
              <section className="workspace-panel mail-next" aria-labelledby="next-task-title">
                <div className="mail-next-copy">
                  <h2 id="next-task-title">이 메일에서 할 일</h2>
                  <p>
                    {selectedMail.schedule
                      ? "메일 원문을 보면서 날짜와 시간을 확인해요."
                      : "메일을 참고해 날짜와 시간을 입력하고 일정 후보로 저장해요."}
                  </p>
                </div>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => openMailReview(selectedMail)}
                >
                  <Icon src={findScheduleIcon} />
                  {candidates.some(
                    (candidate) =>
                      candidate.id === (showGmail ? "gmail:" : "example:") + selectedMail.id
                  )
                    ? "저장한 후보 열기"
                    : selectedMail.schedule
                      ? "일정 찾기"
                      : "일정 직접 작성"}
                </button>
              </section>
            )}
            {activity.length > 0 && (
              <ActivityLog entries={activity.slice(0, 2)} onViewAll={() => openPage("history")} />
            )}
          </main>
        </>
      )}
    </div>
  );
}

export default App;
