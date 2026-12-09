import { useCallback, useEffect, useMemo, useState } from "react";
import { bridge } from "./api/bridge";
import { messageOf, onApiFailure } from "./api/client";
import { getStatus, listNotifications } from "./api/endpoints";
import type { VaultStatus } from "./api/types";
import { AppContext, EMPTY_MAIL_STATE, type AppState, type MailState, type Route } from "./app-state";
import { Notice } from "./components/Notice";
import { Sidebar } from "./components/Sidebar";
import { ComposeScreen } from "./screens/ComposeScreen";
import { FilesScreen } from "./screens/FilesScreen";
import { FindScheduleScreen } from "./screens/FindScheduleScreen";
import { HistoryScreen } from "./screens/HistoryScreen";
import { NotificationsScreen } from "./screens/NotificationsScreen";
import { PrepareScreen } from "./screens/PrepareScreen";
import { ScheduleScreen } from "./screens/ScheduleScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { TrashScreen } from "./screens/TrashScreen";
import { VaultGate } from "./screens/VaultGate";
import { WorkScreen } from "./screens/WorkScreen";

type Boot = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; vault: VaultStatus };

export function App() {
  const [boot, setBoot] = useState<Boot>({ phase: "loading" });
  const [startedAt, setStartedAt] = useState(() => new Date().toISOString());
  const [aiConfigured, setAiConfigured] = useState(false);
  const [route, setRoute] = useState<Route>({ name: "work" });
  const [savedCandidateIds, setSaved] = useState<string[]>([]);
  const [mail, setMailState] = useState<MailState>(EMPTY_MAIL_STATE);
  const [unreadCount, setUnreadCount] = useState(0);

  const load = useCallback(async () => {
    try {
      const info = await bridge().appInfo();
      if (info !== null) setStartedAt(info.startedAt);
      const status = await getStatus();
      setAiConfigured(status.ai.configured);
      setBoot({ phase: "ready", vault: status.vault.status });
    } catch (e) {
      setBoot({ phase: "error", message: messageOf(e) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 화면을 옮길 때마다 읽지 않은 알림 수를 새로 받는다(서류 준비 확인 등이 알림을 만든다).
  const unlocked = boot.phase === "ready" && boot.vault === "UNLOCKED";
  useEffect(() => {
    if (!unlocked) return;
    listNotifications({ status: "UNREAD", limit: 1 })
      .then((r) => setUnreadCount(r.unreadCount))
      .catch(() => undefined);
  }, [route, unlocked]);

  // 어느 화면에서든 보관함이 잠겼다는 응답(423)을 받으면 잠금 해제 화면으로 간다.
  useEffect(
    () =>
      onApiFailure((f) => {
        if (f.code === "VAULT_LOCKED") setBoot({ phase: "ready", vault: "LOCKED" });
      }),
    [],
  );

  const state = useMemo<AppState>(
    () => ({
      route,
      go: setRoute,
      startedAt,
      aiConfigured,
      savedCandidateIds,
      markSaved: (id) => setSaved((prev) => (prev.includes(id) ? prev : [...prev, id])),
      mail,
      setMail: setMailState,
      unreadCount,
      setUnreadCount,
      locked: () => {
        // 잠그면 화면에 남은 메일 내용도 지운다.
        setMailState(EMPTY_MAIL_STATE);
        setBoot({ phase: "ready", vault: "LOCKED" });
      },
    }),
    [route, startedAt, aiConfigured, savedCandidateIds, mail, unreadCount],
  );

  if (boot.phase === "loading") return <main className="gate" aria-busy="true" />;
  if (boot.phase === "error") {
    return (
      <main className="gate">
        <div className="card">
          <h1 className="card-title">로비를 시작하지 못했어요</h1>
          <Notice message={boot.message} />
        </div>
      </main>
    );
  }
  if (boot.vault !== "UNLOCKED") {
    return <VaultGate mode={boot.vault === "UNINITIALIZED" ? "setup" : "unlock"} onDone={() => void load()} />;
  }

  return (
    <AppContext.Provider value={state}>
      <div className="app">
        <Sidebar />
        <Screen route={route} />
      </div>
    </AppContext.Provider>
  );
}

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case "work":
      return <WorkScreen />;
    case "findSchedule":
      return (
        <FindScheduleScreen
          key={`${route.sourceId}-${route.candidateId}`}
          sourceId={route.sourceId}
          candidateId={route.candidateId}
        />
      );
    case "prepare":
      return <PrepareScreen key={route.analysisId} analysisId={route.analysisId} sourceTitle={route.sourceTitle} />;
    case "schedule":
      return <ScheduleScreen />;
    case "compose":
      return <ComposeScreen date={route.date} />;
    case "files":
      return <FilesScreen />;
    case "trash":
      return <TrashScreen />;
    case "history":
      return <HistoryScreen />;
    case "notifications":
      return <NotificationsScreen />;
    case "settings":
      return <SettingsScreen />;
  }
}
