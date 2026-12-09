import { useCallback, useEffect, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { connectGoogle, disconnectGoogle, listConnectors, lockVault, openGoogleAuth } from "../api/endpoints";
import type { ConnectorItem } from "../api/types";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";

const POLL_MS = 2000;
const POLL_LIMIT = 150;

type Feature = "GMAIL_READ" | "CALENDAR_READ";

/** Figma "설정 · Google 계정 연결": 연결 상태(F-03) · 연결(F-01) · 해제(F-04) · 보관함 잠그기(A-04). */
export function SettingsScreen() {
  const { go, locked } = useApp();
  const [google, setGoogle] = useState<ConnectorItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const polling = useRef(false);

  const load = useCallback(async () => {
    const r = await listConnectors();
    const g = r.items[0] ?? null;
    setGoogle(g);
    return g;
  }, []);

  useEffect(() => {
    load().catch((e) => setError(messageOf(e)));
    return () => {
      polling.current = false;
    };
  }, [load]);

  async function connect(feature: Feature) {
    setBusy(true);
    setError(null);
    setInfo(null);
    // 이미 허용한 기능은 함께 다시 요청해 권한이 줄지 않게 한다.
    const features = new Set<Feature>([feature]);
    if (google?.features.gmailRead) features.add("GMAIL_READ");
    if (google?.features.calendarRead) features.add("CALENDAR_READ");
    try {
      const r = await connectGoogle([...features]);
      const opened = await openGoogleAuth(r.authUrl);
      if (!opened) throw new Error();
      setInfo("브라우저에서 Google 로그인을 마치면 자동으로 연결돼요.");
      polling.current = true;
      for (let i = 0; i < POLL_LIMIT && polling.current; i++) {
        await new Promise((res) => setTimeout(res, POLL_MS));
        const g = await load();
        if (g !== null && g.status !== "CONNECTING") {
          setInfo(g.status === "CONNECTED" ? "Google 계정을 연결했어요." : null);
          if (g.status !== "CONNECTED") setError("Google 계정을 연결하지 못했어요. 다시 시도해 주세요.");
          return;
        }
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      polling.current = false;
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await disconnectGoogle();
      await load();
      setInfo("Google 계정 연결을 해제했어요.");
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function lock() {
    setBusy(true);
    try {
      await lockVault();
      locked();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  const connected = google?.status === "CONNECTED";
  const gmailOn = connected && google.features.gmailRead;
  const calendarOn = connected && google.features.calendarRead;

  return (
    <main className="page">
      <PageHeader title="설정">
        <Button onClick={() => go({ name: "work" })}>작업으로 돌아가기</Button>
      </PageHeader>
      <Notice message={error} />
      <Notice message={info} tone="info" />
      <section className="card" aria-label="Google 계정 연결">
        <h2 className="card-title">Google 계정 연결</h2>
        <ServiceRow
          name="Gmail"
          status={gmailOn ? `연결됨 · ${google.accountEmail ?? ""}` : statusText(google, "메일 읽기")}
          on={gmailOn}
          busy={busy}
          onConnect={() => void connect("GMAIL_READ")}
          onDisconnect={() => void disconnect()}
        />
        <div className="divider" />
        <ServiceRow
          name="Google Calendar"
          status={calendarOn ? `연결됨 · ${google.accountEmail ?? ""}` : statusText(google, "캘린더 목록 읽기")}
          on={calendarOn}
          busy={busy}
          onConnect={() => void connect("CALENDAR_READ")}
          onDisconnect={() => void disconnect()}
        />
        <button
          type="button"
          className="link"
          style={{ alignSelf: "flex-start" }}
          onClick={() => setShowHelp((v) => !v)}
        >
          Google Calendar 연결 방법
        </button>
        {showHelp && (
          <p className="card-desc" style={{ fontSize: 13 }}>
            연결을 누르면 기본 브라우저에서 Google 로그인 창이 열려요. 로그인한 뒤 캘린더 읽기를 허용하면 이 화면이
            자동으로 바뀌어요. 로비는 캘린더를 읽기만 하고 Google Calendar에 쓰지 않아요. 연결 해제는 Gmail과 Google
            Calendar를 함께 끊어요.
          </p>
        )}
      </section>
      <section className="card" aria-label="내 자료 보관">
        <h2 className="card-title">내 자료 보관</h2>
        <div className="row">
          <p className="card-desc">보관한 자료는 이 PC에 암호화되어 저장돼요.</p>
          <Button onClick={() => void lock()} disabled={busy}>
            지금 잠그기
          </Button>
        </div>
      </section>
    </main>
  );
}

function statusText(google: ConnectorItem | null, fallback: string): string {
  if (google?.status === "EXPIRED") return "연결이 만료됐어요. 다시 연결해 주세요.";
  if (google?.status === "CONNECTING") return "연결하는 중이에요.";
  if (google?.status === "ERROR") return "연결에 문제가 있어요. 다시 연결해 주세요.";
  return fallback;
}

function ServiceRow(props: {
  name: string;
  status: string;
  on: boolean;
  busy: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div className="row">
      <div className="row-info" style={{ gap: 5 }}>
        <p className="row-title" style={{ fontSize: 15 }}>
          {props.name}
        </p>
        <p className="row-sub" style={{ fontSize: 13 }}>
          {props.status}
        </p>
      </div>
      {props.on ? (
        <Button onClick={props.onDisconnect} disabled={props.busy} aria-label={`${props.name} 연결 해제`}>
          연결 해제
        </Button>
      ) : (
        <Button variant="primary" onClick={props.onConnect} disabled={props.busy} aria-label={`${props.name} 연결`}>
          연결
        </Button>
      )}
    </div>
  );
}
