import type { BackendStatusResult } from "../../../shared/backend";

const serverLabels = { STARTING: "시작 중", READY: "준비 완료", ERROR: "오류" };
const dbLabels = { READY: "준비 완료", MIGRATING: "업데이트 중", ERROR: "오류" };
const vaultLabels = { UNINITIALIZED: "최초 설정 필요", LOCKED: "잠김", UNLOCKED: "잠금 해제됨" };
const errorMessages: Record<string, string> = {
  BACKEND_NOT_CONFIGURED: "로컬 서버 실행 경로를 설정하면 상태를 확인할 수 있어요.",
  BACKEND_UNAVAILABLE: "로컬 서버가 시작되지 않았거나 응답하지 않아요.",
  SESSION_INVALID: "앱 세션을 확인하지 못했어요. RObY를 다시 열어 주세요.",
  INVALID_RESPONSE: "서버의 앱 상태 응답을 읽지 못했어요."
};

export default function BackendStatusCard({
  result,
  onRetry
}: {
  result: BackendStatusResult | null;
  onRetry: () => void;
}): React.JSX.Element {
  const data = result?.status === "ok" ? result.data : null;
  const loading = !result;
  return (
    <section className="settings-card" aria-labelledby="backend-status-title">
      <h2 id="backend-status-title">로컬 서버 상태</h2>
      <div aria-live="polite">
        {loading && <p className="settings-description">로컬 서버를 확인하고 있어요.</p>}
        {result?.status === "error" && (
          <p className="settings-description">
            {errorMessages[result.code] ?? "로컬 서버 상태를 확인하지 못했어요."}
          </p>
        )}
        {data && (
          <>
            <p className="settings-description">
              서버 {serverLabels[data.backend.status]} · DB {dbLabels[data.db.status]}
              {data.db.status === "READY" && ` (스키마 ${data.db.schemaVersion})`}
              {" · "}보관함 {vaultLabels[data.vault.status]}
            </p>
            {data.backend.message && <p className="settings-description">{data.backend.message}</p>}
          </>
        )}
      </div>
      {!loading && (
        <button type="button" className="text-button" onClick={onRetry}>
          서버 상태 다시 확인
        </button>
      )}
    </section>
  );
}
