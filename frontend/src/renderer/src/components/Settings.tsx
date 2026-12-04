import type { GoogleConnection, GoogleService, GoogleStatus } from "../../../shared/google";

import BackendStatusCard from "./BackendStatusCard";
import type { BackendStatusResult } from "../../../shared/backend";

interface SettingsProps {
  backendStatus: { result: BackendStatusResult | null; retry: () => void };
  status: GoogleStatus | null;
  available: boolean;
  statusFailed: boolean;
  pendingService: GoogleService | null;
  error: string;
  onConnect: (service: GoogleService, loadInbox?: boolean) => void;
  onDisconnect: (service: GoogleService) => void;
  onRetry: () => void;
  onBack: () => void;
}

const services = [
  { id: "gmail", name: "Gmail", description: "받은 메일과 첨부파일을 읽을 때 사용해요." },
  {
    id: "calendar",
    name: "Google Calendar",
    description: "계정의 캘린더 목록을 읽어 연결을 확인해요."
  }
] as const;

const statusLabels: Record<GoogleConnection["status"], string> = {
  connected: "연결됨",
  disconnected: "미연결",
  expired: "다시 연결 필요",
  error: "연결 오류"
};

export default function Settings({
  backendStatus,
  status,
  available,
  statusFailed,
  pendingService,
  error,
  onConnect,
  onDisconnect,
  onRetry,
  onBack
}: SettingsProps): React.JSX.Element {
  const waitingForStatus = available && !status && !statusFailed;
  return (
    <main className="settings-page" aria-labelledby="settings-title">
      <header className="settings-header">
        <h1 id="settings-title">설정</h1>
        <button type="button" className="secondary-button" onClick={onBack}>
          작업으로 돌아가기
        </button>
      </header>
      {!available && (
        <p className="desktop-note" role="status">
          지금은 브라우저 미리보기예요. 실계정을 연결하려면 터미널에서 npm run dev를 실행해 열린
          별도 RObY 창을 사용해 주세요.
        </p>
      )}
      {statusFailed && (
        <div className="desktop-note status-retry" role="alert">
          <span>Google 연결 상태를 확인하지 못했어요.</span>
          <button type="button" className="text-button" onClick={onRetry}>
            상태 다시 확인
          </button>
        </div>
      )}
      {error && (
        <p className="settings-error" role="alert">
          {error}
        </p>
      )}
      {window.api?.system && (
        <BackendStatusCard result={backendStatus.result} onRetry={backendStatus.retry} />
      )}
      <section className="settings-card" aria-labelledby="connection-title">
        <h2 id="connection-title">PC 앱 Google 계정 연결</h2>
        <p className="settings-description">
          처음 연결할 때 OAuth JSON을 고르면 Google 로그인 화면이 열려요. 달력으로 일정 가져오기는
          로컬 서버의 Google 연결을 사용해요.
        </p>
        {services.map(({ id, name, description }) => {
          const connection = status?.[id];
          const connected = connection?.status === "connected";
          const label = !available
            ? "PC 앱에서 사용"
            : waitingForStatus
              ? "확인 중"
              : statusFailed
                ? "상태 확인 실패"
                : connection
                  ? statusLabels[connection.status]
                  : "미연결";
          return (
            <div className="settings-row" key={id}>
              <div className="settings-row-copy">
                <div className="settings-row-title">
                  <h3>{name}</h3>
                  <span
                    className={"connection-status" + (connected ? " connection-status--ok" : "")}
                  >
                    {label}
                  </span>
                </div>
                <p>{description}</p>
                {connection?.account && <p>{connection.account}</p>}
                {connection?.lastCheckedAt && (
                  <p>
                    마지막 확인{" "}
                    <time dateTime={connection.lastCheckedAt}>
                      {new Date(connection.lastCheckedAt).toLocaleString("ko-KR")}
                    </time>
                  </p>
                )}
              </div>
              <button
                type="button"
                className={connected ? "secondary-button" : "primary-button"}
                aria-label={name + (connected ? " 연결 해제" : " 연결")}
                disabled={!available || waitingForStatus || pendingService !== null}
                onClick={() => (connected ? onDisconnect(id) : onConnect(id, id === "gmail"))}
              >
                {pendingService === id ? "처리 중…" : connected ? "연결 해제" : "연결"}
              </button>
            </div>
          );
        })}
        <details className="settings-help">
          <summary>Google Calendar 연결 방법</summary>
          <ol>
            <li>Gmail을 설정한 Google Cloud 프로젝트에서 Google Calendar API를 사용 설정해요.</li>
            <li>Google 인증 플랫폼의 데이터 액세스에 캘린더 목록 읽기 범위를 추가해요.</li>
            <li>여기서 Google Calendar 연결을 누르고 같은 데스크톱 OAuth JSON을 선택해요.</li>
          </ol>
          <code>https://www.googleapis.com/auth/calendar.calendarlist.readonly</code>
        </details>
      </section>
      <section className="settings-card">
        <h2>내 자료 보관</h2>
        <p className="settings-description">
          파일은 PC 앱에서 이 PC에 보관해요. 내 자료 메뉴에서 파일을 추가하거나 복사본을 내보낼 수
          있어요.
        </p>
      </section>
    </main>
  );
}
