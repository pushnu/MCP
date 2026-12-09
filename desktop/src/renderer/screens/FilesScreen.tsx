import { useCallback, useEffect, useState } from "react";
import { bridge } from "../api/bridge";
import { messageOf } from "../api/client";
import { addDocuments, listDocuments } from "../api/endpoints";
import type { DocumentItem } from "../api/types";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { Modal } from "../components/Modal";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { formatSize, formatStamp } from "../lib/time";

const NO_CONTENT_API = "보관한 파일 내용을 여는 기능은 아직 준비 중이에요.";

/** 모든 보관 문서(B-05). 여러 쪽이면 끝까지 읽는다. */
export async function loadAllDocuments(): Promise<DocumentItem[]> {
  const out: DocumentItem[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page = await listDocuments(cursor);
    out.push(...page.items);
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return out;
}

/** Figma "내 자료 · 보관한 파일": 목록(B-05) · 파일 추가(B-04) · 휴지통으로 옮기기. */
export function FilesScreen() {
  const { go } = useApp();
  const [docs, setDocs] = useState<DocumentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState<DocumentItem | null>(null);

  const load = useCallback(async () => {
    try {
      const [all, trashed] = await Promise.all([loadAllDocuments(), bridge().trash.list()]);
      setDocs(all.filter((d) => !trashed.includes(d.documentId)));
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const r = await addDocuments();
      if (r === null) return;
      const failed = r.results.filter((x) => x.status === "FAILED");
      setInfo(`이 PC에 파일 ${r.storedCount}개를 보관했어요.`);
      if (failed.length > 0) {
        setError(failed.map((f) => `${f.fileName}: ${f.error?.message ?? "보관하지 못했어요."}`).join("\n"));
      }
      await load();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function moveToTrash(doc: DocumentItem) {
    setError(null);
    try {
      await bridge().trash.add(doc.documentId);
      setInfo(`${doc.fileName}을(를) 휴지통으로 옮겼어요.`);
      await load();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <main className="page">
      <PageHeader title="내 자료">
        <Button onClick={() => go({ name: "trash" })}>휴지통</Button>
        <Button variant="primary" onClick={() => void add()} disabled={busy}>
          파일 추가
        </Button>
      </PageHeader>
      <Notice message={error} />
      <Notice message={info} tone="info" />
      <section className="card" aria-label="보관한 파일">
        <h2 className="card-title">보관한 파일</h2>
        <p className="card-desc">추가한 파일은 이 PC에 암호화해 보관하며 원본 파일은 그대로 유지돼요.</p>
        {docs !== null && docs.length === 0 && (
          <>
            <div className="divider" />
            <p className="empty">보관한 파일이 없어요. 파일 추가를 눌러 보관해 보세요.</p>
          </>
        )}
        {docs?.map((d) => (
          <div key={d.documentId}>
            <div className="divider" />
            <div className="row file-row">
              <div className="row-info">
                <button type="button" className="row-title-link" onClick={() => setPreviewing(d)}>
                  {d.fileName}
                </button>
                <p className="row-sub">
                  {formatSize(d.sizeBytes)} · {formatStamp(d.updatedAt)}
                </p>
              </div>
              <div className="actions">
                <Button onClick={() => setPreviewing(d)}>미리보기</Button>
                <Button disabled title={NO_CONTENT_API}>
                  내보내기
                </Button>
                <Button onClick={() => void moveToTrash(d)}>휴지통으로 옮기기</Button>
              </div>
            </div>
          </div>
        ))}
      </section>
      {previewing !== null && <DocumentPreview doc={previewing} onClose={() => setPreviewing(null)} />}
    </main>
  );
}

/**
 * Figma "내 자료 · PDF 미리보기" 창. 백엔드에 파일 내용을 돌려주는 API가 없어
 * 페이지 대신 보관 정보만 보여주고 페이지 넘기기는 막아 둔다.
 */
function DocumentPreview({ doc, onClose }: { doc: DocumentItem; onClose: () => void }) {
  return (
    <Modal title={doc.fileName} onClose={onClose}>
      <div className="row">
        <Button disabled>이전 페이지</Button>
        <span className="pager">- / -</span>
        <Button disabled>다음 페이지</Button>
      </div>
      <div className="sheet">
        <h3 className="mail-subject" style={{ fontSize: 25 }}>
          {doc.title}
        </h3>
        <p className="row-sub" style={{ fontSize: 13 }}>
          {NO_CONTENT_API}
        </p>
        <div className="divider" />
        <div className="kv">
          <span className="kv-key">파일 형식</span>
          <span className="kv-value">{doc.mimeType}</span>
        </div>
        <div className="kv">
          <span className="kv-key">크기</span>
          <span className="kv-value">{formatSize(doc.sizeBytes)}</span>
        </div>
        <div className="kv">
          <span className="kv-key">버전</span>
          <span className="kv-value">{doc.currentVersion}</span>
        </div>
        <div className="kv">
          <span className="kv-key">보관한 때</span>
          <span className="kv-value">{formatStamp(doc.updatedAt)}</span>
        </div>
      </div>
    </Modal>
  );
}
