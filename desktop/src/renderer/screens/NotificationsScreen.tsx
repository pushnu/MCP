import { useEffect, useState } from "react";
import { ApiFailure, messageOf } from "../api/client";
import { listNotifications, updateNotification } from "../api/endpoints";
import type { NotificationItem } from "../api/types";
import { useApp, type Route } from "../app-state";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { formatStamp } from "../lib/time";

const TYPE_LABEL: Record<string, string> = {
  MISSING_INFO: "입력 정보 부족",
  MISSING_ATTACHMENT: "첨부 부족",
  DEADLINE_SOON: "마감 임박",
  DOCUMENT_EXPIRING: "문서 만료 예정",
  CALENDAR_CONFLICT: "일정 겹침",
  SOURCE_CHANGED: "원문 바뀜",
  CONNECTOR_EXPIRED: "연결 만료",
};

/** 알림 대상 → 해결할 화면. 부족한 개인정보·문서는 내 자료에서 채운다. */
export function targetRoute(n: NotificationItem): { route: Route; label: string } | null {
  const t = n.target;
  if (t === null) return null;
  switch (t.type) {
    case "PROFILE":
    case "DOCUMENT_UPLOAD":
    case "DOCUMENT":
      return { route: { name: "files" }, label: "내 자료 열기" };
    case "ANALYSIS":
      return t.id === null
        ? null
        : { route: { name: "prepare", analysisId: t.id, sourceTitle: n.title }, label: "서류 준비 열기" };
    case "CANDIDATE":
    case "EVENT":
      return { route: { name: "schedule" }, label: "일정 열기" };
    case "CONNECTOR":
      return { route: { name: "settings" }, label: "설정 열기" };
    default:
      return null;
  }
}

/** 알림 목록(I-01)과 읽음 처리(I-02). 화면 설계가 없어 처리 기록 화면과 같은 모양으로 만든다. */
export function NotificationsScreen() {
  const { go, setUnreadCount } = useApp();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listNotifications({ status: unreadOnly ? "UNREAD" : undefined })
      .then((r) => {
        if (cancelled) return;
        setItems(r.items);
        setNextCursor(r.nextCursor);
        setUnreadCount(r.unreadCount);
        setError(null);
      })
      .catch((e) => !cancelled && setError(messageOf(e)));
    return () => {
      cancelled = true;
    };
  }, [unreadOnly, setUnreadCount]);

  async function more() {
    if (nextCursor === null) return;
    try {
      const r = await listNotifications({ status: unreadOnly ? "UNREAD" : undefined, cursor: nextCursor });
      setItems((prev) => [...prev, ...r.items]);
      setNextCursor(r.nextCursor);
      setUnreadCount(r.unreadCount);
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function mark(n: NotificationItem, status: "READ" | "UNREAD"): Promise<boolean> {
    setBusyId(n.notificationId);
    setError(null);
    try {
      const r = await updateNotification(n.notificationId, status);
      setUnreadCount(r.unreadCount);
      setItems((prev) =>
        unreadOnly && status === "READ"
          ? prev.filter((x) => x.notificationId !== n.notificationId)
          : prev.map((x) => (x.notificationId === n.notificationId ? { ...x, status } : x)),
      );
      return true;
    } catch (e) {
      // 조건이 채워져 해제된 알림은 404다. 목록에서 뺀다.
      if (e instanceof ApiFailure && e.status === 404) {
        setItems((prev) => prev.filter((x) => x.notificationId !== n.notificationId));
        setError("이미 해결된 알림이라 목록에서 뺐어요.");
      } else {
        setError(messageOf(e));
      }
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function open(n: NotificationItem, to: Route) {
    if (n.status === "UNREAD" && !(await mark(n, "READ"))) return;
    go(to);
  }

  return (
    <main className="page">
      <PageHeader title="알림">
        <Button onClick={() => go({ name: "work" })}>작업으로 돌아가기</Button>
      </PageHeader>
      <section className="card" aria-label="알림 목록">
        <h2 className="card-title">챙겨야 할 일</h2>
        <p className="card-desc">부족한 정보를 채우거나 조건이 맞으면 알림은 저절로 사라져요.</p>
        <div className="actions" role="group" aria-label="알림 필터" style={{ gap: 7 }}>
          {[
            { key: false, label: "전체" },
            { key: true, label: "안 읽음" },
          ].map((f) =>
            f.key === unreadOnly ? (
              <span key={f.label} className="badge" aria-current="true">
                {f.label}
              </span>
            ) : (
              <Button key={f.label} onClick={() => setUnreadOnly(f.key)}>
                {f.label}
              </Button>
            ),
          )}
        </div>
        <Notice message={error} />
        <div className="divider" />
        {items.length === 0 && <p className="empty">{unreadOnly ? "읽지 않은 알림이 없어요." : "알림이 없어요."}</p>}
        {items.map((n) => {
          const target = targetRoute(n);
          const busy = busyId === n.notificationId;
          return (
            <div key={n.notificationId}>
              <div className={n.status === "UNREAD" ? "row notification-unread" : "row"}>
                <div className="row-info">
                  <p className="row-title">{n.title}</p>
                  {n.message !== null && <p className="row-sub">{n.message}</p>}
                  <p className="row-sub">
                    {TYPE_LABEL[n.type] ?? n.type}
                    {n.dueAt !== null && ` · 마감 ${formatStamp(n.dueAt)}`} · {formatStamp(n.createdAt)}
                  </p>
                </div>
                <div className="actions">
                  <Button
                    onClick={() => void mark(n, n.status === "UNREAD" ? "READ" : "UNREAD")}
                    disabled={busy}
                    aria-label={`${n.title} ${n.status === "UNREAD" ? "읽음으로 표시" : "안 읽음으로 표시"}`}
                  >
                    {n.status === "UNREAD" ? "읽음" : "안 읽음"}
                  </Button>
                  {target !== null && (
                    <Button variant="primary" onClick={() => void open(n, target.route)} disabled={busy}>
                      {target.label}
                    </Button>
                  )}
                </div>
              </div>
              <div className="divider" style={{ marginTop: 17 }} />
            </div>
          );
        })}
        {nextCursor !== null && (
          <div className="form-actions">
            <Button onClick={() => void more()}>더 보기</Button>
          </div>
        )}
      </section>
    </main>
  );
}
