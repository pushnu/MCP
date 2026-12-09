import { useCallback, useEffect, useState } from "react";
import { bridge } from "../api/bridge";
import { messageOf } from "../api/client";
import { deleteDocument } from "../api/endpoints";
import type { DocumentItem } from "../api/types";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { formatSize, formatStamp } from "../lib/time";
import { loadAllDocuments } from "./FilesScreen";

/**
 * Figma "내 자료 · 휴지통". 휴지통은 이 PC(Electron Main)가 기억하는 목록이다.
 * 복원은 목록에서 빼고, 영구 삭제는 확인을 받은 뒤 B-08로 지운다.
 */
export function TrashScreen() {
  const { go } = useApp();
  const [docs, setDocs] = useState<DocumentItem[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [all, trashed] = await Promise.all([loadAllDocuments(), bridge().trash.list()]);
      // 다른 곳에서 이미 지운 문서는 휴지통 목록에서도 정리한다.
      const alive = new Set(all.map((d) => d.documentId));
      await Promise.all(trashed.filter((id) => !alive.has(id)).map((id) => bridge().trash.remove(id)));
      setDocs(all.filter((d) => trashed.includes(d.documentId)));
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function restore(doc: DocumentItem) {
    setError(null);
    await bridge().trash.remove(doc.documentId);
    setInfo(`${doc.fileName}을(를) 내 자료로 복원했어요.`);
    await load();
  }

  async function purge(doc: DocumentItem) {
    setError(null);
    try {
      await deleteDocument(doc.documentId, doc.currentVersion);
      await bridge().trash.remove(doc.documentId);
      setConfirming(null);
      setInfo(`${doc.fileName}을(를) 영구 삭제했어요.`);
      await load();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <main className="page">
      <PageHeader title="휴지통">
        <Button onClick={() => go({ name: "files" })}>내 자료로 돌아가기</Button>
      </PageHeader>
      <Notice message={error} />
      <Notice message={info} tone="info" />
      <section className="card" aria-label="휴지통에 있는 파일">
        <h2 className="card-title">휴지통에 있는 파일</h2>
        <p className="card-desc">파일을 내 자료로 복원하거나 영구 삭제할 수 있어요.</p>
        {docs !== null && docs.length === 0 && (
          <>
            <div className="divider" />
            <p className="empty">휴지통이 비어 있어요.</p>
          </>
        )}
        {docs?.map((d) => (
          <div key={d.documentId}>
            <div className="divider" />
            <div className="row file-row">
              <div className="row-info">
                <p className="row-title">{d.fileName}</p>
                <p className="row-sub">
                  {formatSize(d.sizeBytes)} · {formatStamp(d.updatedAt)}
                </p>
              </div>
              {confirming === d.documentId ? (
                <div className="actions">
                  <span className="confirm-text">영구 삭제하면 되돌릴 수 없어요.</span>
                  <Button onClick={() => setConfirming(null)}>취소</Button>
                  <Button variant="danger" onClick={() => void purge(d)}>
                    삭제 확인
                  </Button>
                </div>
              ) : (
                <div className="actions">
                  <Button onClick={() => void restore(d)}>복원</Button>
                  <Button variant="danger" onClick={() => setConfirming(d.documentId)}>
                    영구 삭제
                  </Button>
                </div>
              )}
            </div>
          </div>
        ))}
      </section>
    </main>
  );
}
