import { useCallback, useEffect, useMemo, useState } from "react";
import { messageOf } from "../api/client";
import {
  getCandidate,
  getSource,
  importGoogleCalendar,
  importIcsFile,
  importIcsUrl,
  listCandidates,
  listEvents,
  updateCandidate,
} from "../api/endpoints";
import type { CandidateDetail, CandidateItem, EventItem, IcsImportResponse } from "../api/types";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { Modal } from "../components/Modal";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { importSummary } from "../lib/labels";
import { formatSchedule, kstDateKey, kstParts, monthGrid, monthRange } from "../lib/time";
import { CalendarItemDialog, type CalendarItem } from "./CalendarItemDialog";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

interface Entry {
  key: string;
  title: string;
  kind: "event" | "pending" | "draft";
  item: CalendarItem;
}

function todayParts() {
  return kstParts(new Date().toISOString());
}

/** Figma "일정 · 월간 달력": 등록 일정(H-02)과 검토 대기 후보(G-03)를 한 달에 보여준다. */
export function ScheduleScreen() {
  const { go, savedCandidateIds } = useApp();
  const today = todayParts();
  const [ym, setYm] = useState({ year: today.year, month: today.month });
  const [events, setEvents] = useState<EventItem[]>([]);
  const [candidates, setCandidates] = useState<CandidateItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState<CalendarItem | null>(null);
  const [icsOpen, setIcsOpen] = useState(false);
  const [reload, setReload] = useState(0);

  const range = useMemo(() => monthRange(ym.year, ym.month), [ym]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    Promise.all([
      listEvents(range.start, range.end),
      listCandidates({ status: ["PENDING_REVIEW"], from: range.start, to: range.end }),
    ])
      .then(([e, c]) => {
        if (cancelled) return;
        setEvents(e.items);
        setCandidates(c.items);
      })
      .catch((e) => !cancelled && setError(messageOf(e)));
    return () => {
      cancelled = true;
    };
  }, [range, reload]);

  const entriesByDay = useMemo(() => {
    const map = new Map<string, Entry[]>();
    const push = (day: string, entry: Entry) => map.set(day, [...(map.get(day) ?? []), entry]);
    for (const e of events) {
      push(kstDateKey(e.start), { key: e.eventId, title: e.title, kind: "event", item: { type: "event", event: e } });
    }
    for (const c of candidates) {
      if (c.start === null) continue;
      push(kstDateKey(c.start), {
        key: c.candidateId,
        title: c.title,
        kind: savedCandidateIds.includes(c.candidateId) ? "draft" : "pending",
        item: { type: "candidate", candidateId: c.candidateId },
      });
    }
    return map;
  }, [events, candidates, savedCandidateIds]);

  function shift(delta: number) {
    setYm((prev) => {
      const m = prev.month + delta;
      if (m < 1) return { year: prev.year - 1, month: 12 };
      if (m > 12) return { year: prev.year + 1, month: 1 };
      return { year: prev.year, month: m };
    });
  }

  async function importGoogle() {
    setImporting(true);
    setError(null);
    setInfo(null);
    try {
      const r = await importGoogleCalendar(range.start, range.end);
      setInfo(importSummary("Google Calendar", r));
      setReload((n) => n + 1);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setImporting(false);
    }
  }

  const todayKey = `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`;
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  return (
    <main className="page">
      <PageHeader title="일정">
        <Button onClick={() => go({ name: "work" })}>메일로 돌아가기</Button>
      </PageHeader>
      <Notice message={error} />
      <Notice message={info} tone="info" />
      <section className="card calendar-card" aria-label="월간 달력">
        <div className="calendar-top">
          <div className="calendar-nav">
            <Button tall onClick={() => shift(-1)}>
              이전 달
            </Button>
            <Button tall onClick={() => setYm({ year: today.year, month: today.month })}>
              오늘
            </Button>
            <Button tall onClick={() => shift(1)}>
              다음 달
            </Button>
          </div>
          <h2 className="calendar-month" aria-live="polite">
            {ym.year}년 {ym.month}월
          </h2>
          <div className="actions">
            <Button tall onClick={() => setIcsOpen(true)} disabled={importing}>
              ICS 가져오기
            </Button>
            <Button tall onClick={() => void importGoogle()} disabled={importing}>
              {importing ? "가져오는 중" : "Google Calendar 가져오기"}
            </Button>
          </div>
        </div>
        <div className="legend">
          <span className="chip chip-event">등록 일정</span>
          <span className="chip chip-pending">검토 대기</span>
          <span className="chip chip-draft">이번 실행의 초안</span>
        </div>
        <div className="cal-grid" role="grid" aria-label={`${ym.year}년 ${ym.month}월`}>
          {WEEKDAYS.map((w) => (
            <div key={w} className="cal-weekday" role="columnheader">
              {w}
            </div>
          ))}
          {monthGrid(ym.year, ym.month)
            .flat()
            .map((cell) => (
              <div key={cell.key} className={cell.inMonth ? "cal-cell" : "cal-cell other"} role="gridcell">
                <button
                  type="button"
                  className={cell.key === todayKey ? "cal-day today" : "cal-day"}
                  aria-label={`${cell.key} 일정 직접 작성`}
                  onClick={() => go({ name: "compose", date: cell.key })}
                >
                  {cell.day}
                </button>
                {(entriesByDay.get(cell.key) ?? []).map((e) => (
                  <div className="cal-entry" key={e.key}>
                    <div className={`cal-chip ${e.kind}`}>
                      <span title={e.title}>{e.title}</span>
                      {e.kind !== "event" && <span className="cal-chip-tag">검토 대기</span>}
                    </div>
                    <button
                      type="button"
                      className="cal-more"
                      aria-label={`${cell.key} ${e.title}${e.kind === "event" ? "" : " 검토 대기"} 일정 보기`}
                      onClick={() => setOpen(e.item)}
                    >
                      일정 보기
                    </button>
                  </div>
                ))}
              </div>
            ))}
        </div>
      </section>
      <SavedCandidates ids={savedCandidateIds} reload={reload} onChanged={refresh} />
      {open !== null && <CalendarItemDialog item={open} onClose={() => setOpen(null)} onChanged={refresh} />}
      {icsOpen && (
        <IcsDialog
          onClose={() => setIcsOpen(false)}
          onImported={(message) => {
            setIcsOpen(false);
            setError(null);
            setInfo(message);
            refresh();
          }}
        />
      )}
    </main>
  );
}

/** G-01 방법 1·2: ICS 파일(Main이 고른다) 또는 https 주소. 시간대 없는 일정은 한국 시간으로 본다. */
function IcsDialog({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(load: () => Promise<IcsImportResponse | null>, from: string) {
    setBusy(true);
    setError(null);
    try {
      const r = await load();
      if (r === null) {
        setBusy(false);
        return;
      }
      const failed = r.errors.length > 0 ? ` 읽지 못한 일정 ${r.errors.length}개는 건너뛰었어요.` : "";
      onImported(importSummary(from, r) + failed);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  function fromUrl() {
    const trimmed = url.trim();
    if (!trimmed.startsWith("https://")) {
      setError("https://로 시작하는 주소를 넣어 주세요.");
      return;
    }
    void run(() => importIcsUrl(trimmed), "ICS 주소");
  }

  return (
    <Modal title="ICS 가져오기" onClose={onClose} closeLabel="취소">
      <p className="card-desc">가져온 일정은 바로 등록되지 않고 검토 대기 후보로 달력에 보여요.</p>
      <div className="row">
        <div className="row-info">
          <p className="row-title">파일에서</p>
          <p className="row-sub">내 PC의 .ics 파일을 골라요.</p>
        </div>
        <Button onClick={() => void run(importIcsFile, "ICS 파일")} disabled={busy}>
          파일 고르기
        </Button>
      </div>
      <div className="divider" />
      <div className="form">
        <label className="field">
          <span className="field-label">구독 주소 (https)</span>
          <input
            className="input"
            value={url}
            maxLength={2000}
            placeholder="https://"
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
      </div>
      <Notice message={error} />
      <div className="form-actions">
        <Button variant="primary" onClick={fromUrl} disabled={busy}>
          {busy ? "가져오는 중" : "주소에서 가져오기"}
        </Button>
      </div>
    </Modal>
  );
}

const ORIGIN_LABEL = { ANALYSIS: "Gmail", ICS: "ICS", GOOGLE_CALENDAR: "Google Calendar" } as const;

/** Figma "이번 앱 실행 중 저장한 후보": 열고 수정 · 삭제(G-05 EXCLUDED, 확인 후). */
function SavedCandidates({ ids, reload, onChanged }: { ids: string[]; reload: number; onChanged: () => void }) {
  const { go } = useApp();
  const [rows, setRows] = useState<{ c: CandidateDetail; sourceTitle: string | null }[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      ids.map(async (id) => {
        const c = await getCandidate(id);
        const sourceTitle =
          c.origin.sourceId === null ? null : ((await getSource(c.origin.sourceId).catch(() => null))?.title ?? null);
        return { c, sourceTitle };
      }),
    )
      .then((r) => !cancelled && setRows(r.filter((x) => x.c.status !== "EXCLUDED")))
      .catch((e) => !cancelled && setError(messageOf(e)));
    return () => {
      cancelled = true;
    };
  }, [ids, reload]);

  async function exclude(c: CandidateDetail) {
    setError(null);
    try {
      await updateCandidate(c.candidateId, { revision: c.revision, status: "EXCLUDED" });
      setConfirming(null);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <section className="card" aria-label="이번 앱 실행 중 저장한 후보">
      <h2 className="card-title">이번 앱 실행 중 저장한 후보</h2>
      <Notice message={error} />
      {rows.length === 0 && (
        <>
          <div className="divider" />
          <p className="empty">메일에서 일정 후보를 저장하면 여기에 보여요.</p>
        </>
      )}
      {rows.map(({ c, sourceTitle }) => (
        <div key={c.candidateId}>
          <div className="divider" />
          <div className="row saved-row">
            <div className="row-info">
              <p className="saved-title">{c.title}</p>
              <p className="saved-when">{formatSchedule(c.start, c.end, c.allDay)}</p>
              <p className="row-sub">
                {ORIGIN_LABEL[c.origin.type]}
                {sourceTitle !== null && ` · ${sourceTitle}`}
              </p>
            </div>
            {c.status === "REGISTERED" ? (
              <span className="badge">등록됨</span>
            ) : confirming === c.candidateId ? (
              <div className="actions">
                <span className="confirm-text">이 일정 후보를 삭제할까요?</span>
                <Button onClick={() => setConfirming(null)}>취소</Button>
                <Button variant="danger" onClick={() => void exclude(c)}>
                  삭제 확인
                </Button>
              </div>
            ) : (
              <div className="actions">
                <Button
                  onClick={() => go({ name: "findSchedule", sourceId: c.origin.sourceId, candidateId: c.candidateId })}
                >
                  열고 수정
                </Button>
                <Button variant="danger" onClick={() => setConfirming(c.candidateId)}>
                  삭제
                </Button>
              </div>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}
