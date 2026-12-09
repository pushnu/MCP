import { useEffect, useState, type FormEvent } from "react";
import { ApiFailure, messageOf } from "../api/client";
import {
  getSource,
  importIcsAttachment,
  importMail,
  listAuditLogs,
  listConnectors,
  searchMail,
} from "../api/endpoints";
import type { AuditLogItem, MailItem, SourceDetail } from "../api/types";
import { useApp } from "../app-state";
import { AuditRow } from "../components/AuditRow";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { SourceEntryCard } from "../components/SourceEntry";
import { importSummary } from "../lib/labels";
import { formatDot, formatMonthDay, formatSize } from "../lib/time";

/** Figma "Gmail 검색 · 첨부파일": 메일 목록(F-05) · 미리보기(F-06 → C-02) · 최근 처리 기록(I-03). */
export function WorkScreen() {
  const { mail, setMail, go, startedAt } = useApp();
  const [searching, setSearching] = useState(false);
  const [listError, setListError] = useState<{ message: string; needsGoogle: boolean } | null>(null);
  const [source, setSource] = useState<SourceDetail | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [previewInfo, setPreviewInfo] = useState<string | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);

  useEffect(() => {
    listConnectors()
      .then((r) => setAccountEmail(r.items[0]?.accountEmail ?? null))
      .catch(() => setAccountEmail(null));
    listAuditLogs({ from: startedAt, limit: 3 })
      .then((r) => setLogs(r.items))
      .catch(() => setLogs([]));
  }, [startedAt]);

  // 일정 찾기에서 돌아왔을 때 고른 메일을 다시 보여준다.
  useEffect(() => {
    if (mail.selectedSourceId === null || source !== null) return;
    getSource(mail.selectedSourceId)
      .then(setSource)
      .catch((e) => setPreviewError(messageOf(e)));
  }, [mail.selectedSourceId, source]);

  async function search(opts: { recent?: boolean; more?: boolean } = {}) {
    setSearching(true);
    setListError(null);
    const keywords = opts.recent ? "" : mail.keywords.trim();
    try {
      const r = await searchMail({
        keywords: keywords === "" ? undefined : keywords,
        hasAttachment: mail.hasAttachment || undefined,
        scheduleOnly: opts.recent ? false : undefined,
        cursor: opts.more ? (mail.nextCursor ?? undefined) : undefined,
      });
      setMail((prev) => ({
        ...prev,
        keywords: opts.recent ? "" : prev.keywords,
        searchedKeywords: keywords,
        items: opts.more ? [...prev.items, ...r.items] : r.items,
        nextCursor: r.nextCursor,
      }));
    } catch (e) {
      const needsGoogle = e instanceof ApiFailure && e.code.startsWith("GOOGLE_");
      setListError({ message: messageOf(e), needsGoogle });
    } finally {
      setSearching(false);
    }
  }

  async function open(item: MailItem) {
    setMail((prev) => ({ ...prev, selectedMessageId: item.messageId, selectedSourceId: null }));
    setSource(null);
    setPreviewError(null);
    setPreviewInfo(null);
    setOpening(true);
    try {
      const sourceId = item.importedSourceId ?? (await importMail(item.messageId)).sourceId;
      const detail = await getSource(sourceId);
      setMail((prev) => ({
        ...prev,
        selectedSourceId: sourceId,
        items: prev.items.map((m) => (m.messageId === item.messageId ? { ...m, importedSourceId: sourceId } : m)),
      }));
      setSource(detail);
    } catch (e) {
      setPreviewError(messageOf(e));
    } finally {
      setOpening(false);
    }
  }

  async function saveAttachment(attachmentId: string) {
    if (source?.gmail == null) return;
    setSavingId(attachmentId);
    setPreviewError(null);
    try {
      await importMail(source.gmail.messageId, [attachmentId]);
      setSource(await getSource(source.sourceId));
    } catch (e) {
      setPreviewError(messageOf(e));
    } finally {
      setSavingId(null);
    }
  }

  /** G-01 방법 3: 아직 저장하지 않은 첨부는 먼저 가져온다. */
  async function importIcs(attachmentId: string) {
    if (source === null) return;
    setSavingId(attachmentId);
    setPreviewError(null);
    setPreviewInfo(null);
    try {
      const attachment = source.attachments.find((a) => a.attachmentId === attachmentId);
      if (attachment !== undefined && !attachment.imported && source.gmail !== null) {
        await importMail(source.gmail.messageId, [attachmentId]);
      }
      const r = await importIcsAttachment(source.sourceId, attachmentId);
      setPreviewInfo(`${importSummary("첨부 일정 파일", r)} 일정 화면에서 확인할 수 있어요.`);
      setSource(await getSource(source.sourceId));
    } catch (e) {
      setPreviewError(messageOf(e));
    } finally {
      setSavingId(null);
    }
  }

  /** C-01로 등록한 출처를 미리보기에 띄운다. 일정 찾기는 같은 카드에서 이어간다. */
  async function showCreated(sourceId: string, alreadyExists: boolean) {
    setMail((prev) => ({ ...prev, selectedMessageId: null, selectedSourceId: sourceId }));
    setPreviewError(null);
    setPreviewInfo(alreadyExists ? "같은 내용이 이미 있어 그 출처를 열었어요." : null);
    try {
      setSource(await getSource(sourceId));
    } catch (e) {
      setSource(null);
      setPreviewError(messageOf(e));
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void search();
  }

  const selected = mail.items.find((m) => m.messageId === mail.selectedMessageId) ?? null;

  return (
    <>
      <section className="split-list" aria-label="메일 목록">
        <div className="row">
          <h1 className="split-title">Gmail</h1>
          <Button onClick={() => void search({ recent: true })} disabled={searching}>
            최근 메일
          </Button>
        </div>
        <form className="search-row" onSubmit={submit} role="search">
          <label className="search-box">
            <Icon name="search" />
            <input
              aria-label="메일 검색어"
              value={mail.keywords}
              maxLength={200}
              placeholder="검색어"
              onChange={(e) => {
                const keywords = e.target.value;
                setMail((prev) => ({ ...prev, keywords }));
              }}
            />
          </label>
          <Button variant="primary" type="submit" disabled={searching}>
            검색
          </Button>
        </form>
        <div>
          <Button
            className="toggle"
            aria-pressed={mail.hasAttachment}
            onClick={() => setMail((prev) => ({ ...prev, hasAttachment: !prev.hasAttachment }))}
          >
            첨부파일 있는 메일
          </Button>
        </div>
        {listError !== null && (
          <>
            <Notice message={listError.message} />
            {listError.needsGoogle && (
              <div>
                <Button onClick={() => go({ name: "settings" })}>Google 계정 연결하러 가기</Button>
              </div>
            )}
          </>
        )}
        {mail.searchedKeywords !== null && (
          <div className="list-info">
            <span>
              {mail.searchedKeywords === "" ? "Gmail 최근 메일" : `Gmail 검색 결과 · ${mail.searchedKeywords}`}
            </span>
            <span className="badge">{mail.items.length}개</span>
          </div>
        )}
        <div className="mail-list">
          {mail.items.map((m) => (
            <button
              key={m.messageId}
              type="button"
              className="mail-item"
              aria-pressed={m.messageId === mail.selectedMessageId}
              onClick={() => void open(m)}
            >
              <span className="mail-item-head">
                <span className="mail-item-title">{m.subject}</span>
                <span className="mail-item-date">{formatMonthDay(m.receivedAt)}</span>
              </span>
              <span className="mail-item-sub">{m.from.name ?? m.from.email ?? "보낸 사람 없음"}</span>
              <span className="mail-item-sub">{m.snippet}</span>
            </button>
          ))}
          {mail.searchedKeywords !== null && mail.items.length === 0 && !searching && (
            <p className="empty">찾은 메일이 없어요.</p>
          )}
          {mail.nextCursor !== null && (
            <Button onClick={() => void search({ more: true })} disabled={searching}>
              더 보기
            </Button>
          )}
        </div>
      </section>

      <section className="split-main" aria-label="메일 미리보기">
        <div className="split-caption">
          <span>메일 미리보기</span>
          {selected !== null && <small>받은 날짜 {formatDot(selected.receivedAt)}</small>}
        </div>
        <Notice message={previewError} />
        <Notice message={previewInfo} tone="info" />
        {source === null ? (
          <div className="card">
            <p className="card-desc">
              {opening ? "메일을 불러오는 중이에요." : "왼쪽에서 메일을 고르면 원문을 볼 수 있어요."}
            </p>
          </div>
        ) : (
          <>
            <MailPreview
              source={source}
              accountEmail={accountEmail}
              savingId={savingId}
              onSave={saveAttachment}
              onImportIcs={importIcs}
            />
            <div className="card">
              <div className="row">
                <div className="row-info">
                  <p className="card-title-sm">이 메일에서 할 일</p>
                  <p className="row-sub" style={{ fontSize: 13 }}>
                    메일 원문을 보면서 날짜와 시간을 확인하고, 분석한 메일은 낼 서류를 준비해요.
                  </p>
                </div>
                <div className="actions">
                  <Button
                    onClick={() =>
                      go({ name: "prepare", analysisId: source.analysisIds.at(-1)!, sourceTitle: source.title })
                    }
                    disabled={source.analysisIds.length === 0}
                    title={source.analysisIds.length === 0 ? "일정 찾기로 메일을 분석한 뒤 쓸 수 있어요." : undefined}
                  >
                    서류 준비
                  </Button>
                  <Button variant="primary" onClick={() => go({ name: "findSchedule", sourceId: source.sourceId })}>
                    일정 찾기
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
        <SourceEntryCard onCreated={(id, exists) => void showCreated(id, exists)} />
        <div className="card">
          <div className="row">
            <p className="card-title-sm">최근 처리 기록</p>
            <button type="button" className="link" onClick={() => go({ name: "history" })}>
              전체 보기
            </button>
          </div>
          {logs.length === 0 ? (
            <p className="empty">이번 실행에서 처리한 작업이 아직 없어요.</p>
          ) : (
            logs.map((log) => <AuditRow key={log.logId} log={log} />)
          )}
        </div>
      </section>
    </>
  );
}

function MailPreview({
  source,
  accountEmail,
  savingId,
  onSave,
  onImportIcs,
}: {
  source: SourceDetail;
  accountEmail: string | null;
  savingId: string | null;
  onSave: (attachmentId: string) => Promise<void>;
  onImportIcs: (attachmentId: string) => Promise<void>;
}) {
  const sender = source.sender;
  const senderText =
    sender === null
      ? "알 수 없음"
      : sender.email === null
        ? (sender.name ?? "알 수 없음")
        : `${sender.name ?? ""} <${sender.email}>`.trim();
  const body = [...source.blocks]
    .sort((a, b) => a.order - b.order)
    .map((b) => b.text)
    .join("\n");
  return (
    <article className="card">
      <h2 className="mail-subject">{source.title}</h2>
      <div className="kv-list">
        <div className="kv">
          <span className="kv-key">보낸 사람</span>
          <span className="kv-value">{senderText}</span>
        </div>
        {source.gmail !== null && (
          <div className="kv">
            <span className="kv-key">받는 사람</span>
            <span className="kv-value">{accountEmail === null ? "나" : `나 <${accountEmail}>`}</span>
          </div>
        )}
      </div>
      <div className="divider" />
      <p className="mail-body">{body}</p>
      {source.attachments.length > 0 && (
        <>
          <div className="divider" />
          <div className="attachments">
            <p className="row-title">첨부파일 {source.attachments.length}개</p>
            {source.attachments.map((a) => (
              <div className="row" key={a.attachmentId}>
                <p className="row-sub" style={{ fontSize: 13 }}>
                  {a.fileName} · {formatSize(a.sizeBytes)}
                </p>
                <div className="actions">
                  {isIcs(a) && (
                    <Button
                      onClick={() => void onImportIcs(a.attachmentId)}
                      disabled={savingId !== null}
                      aria-label={`${a.fileName} 일정 가져오기`}
                    >
                      일정 가져오기
                    </Button>
                  )}
                  <Button
                    onClick={() => void onSave(a.attachmentId)}
                    disabled={a.imported || savingId !== null}
                    aria-label={`${a.fileName} 저장`}
                  >
                    {a.imported ? "저장됨" : savingId === a.attachmentId ? "처리 중" : "저장"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </article>
  );
}

function isIcs(a: { fileName: string; mimeType: string }): boolean {
  return a.mimeType === "text/calendar" || a.fileName.toLowerCase().endsWith(".ics");
}
