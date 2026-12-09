import { useCallback, useEffect, useState } from "react";
import { messageOf } from "../api/client";
import { addDocuments, addDocumentVersion, exportDocument, listDocuments, trashDocument } from "../api/endpoints";
import type { DocumentItem } from "../api/types";
import { useApp } from "../app-state";
import { Button } from "../components/Button";
import { DocumentInfo } from "../components/DocumentInfo";
import { DocumentPreview } from "../components/DocumentPreview";
import { Notice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { ProfileCard } from "../components/ProfileCard";
import { formatSize, formatStamp } from "../lib/time";

/** 보관 문서(B-05). 여러 쪽이면 끝까지 읽는다. inTrash면 휴지통에 있는 것만. */
export async function loadAllDocuments(inTrash = false): Promise<DocumentItem[]> {
  const out: DocumentItem[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page = await listDocuments(cursor, inTrash);
    out.push(...page.items);
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return out;
}

/**
 * Figma "내 자료 · 보관한 파일": 목록(B-05) · 파일 추가(B-04) · 미리보기·내보내기(B-09) · 휴지통으로 옮기기(B-10).
 * Figma에 없는 정보(B-06), 새 버전(B-07), 개인정보 항목(B-01~B-03)은 같은 모양으로 더했다.
 */
export function FilesScreen() {
  const { go } = useApp();
  const [docs, setDocs] = useState<DocumentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState<DocumentItem | null>(null);
  const [inspecting, setInspecting] = useState<DocumentItem | null>(null);

  const load = useCallback(async () => {
    try {
      setDocs(await loadAllDocuments());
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
      await trashDocument(doc.documentId, doc.currentVersion);
      setInfo(`${doc.fileName}을(를) 휴지통으로 옮겼어요.`);
      await load();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function newVersion(doc: DocumentItem) {
    setError(null);
    setInfo(null);
    try {
      const r = await addDocumentVersion(doc.documentId, doc.currentVersion);
      if (r === null) return;
      setInfo(`${doc.fileName}을(를) 버전 ${r.version}(으)로 바꿨어요. 이전 버전은 이력으로 남아요.`);
      await load();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function exportFile(doc: DocumentItem) {
    setError(null);
    setInfo(null);
    try {
      const saved = await exportDocument(doc.documentId, doc.fileName);
      if (saved !== null) setInfo(`${saved}(으)로 내보냈어요.`);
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
                  {d.currentVersion > 1 && ` · 버전 ${d.currentVersion}`}
                </p>
              </div>
              <div className="actions">
                <Button onClick={() => setPreviewing(d)}>미리보기</Button>
                <Button onClick={() => setInspecting(d)}>정보</Button>
                <Button onClick={() => void exportFile(d)}>내보내기</Button>
                <Button onClick={() => void newVersion(d)}>새 버전</Button>
                <Button onClick={() => void moveToTrash(d)}>휴지통으로 옮기기</Button>
              </div>
            </div>
          </div>
        ))}
      </section>
      <ProfileCard />
      {inspecting !== null && <DocumentInfo doc={inspecting} onClose={() => setInspecting(null)} />}
      {previewing !== null && (
        <DocumentPreview doc={previewing} onClose={() => setPreviewing(null)} onExport={(d) => void exportFile(d)} />
      )}
    </main>
  );
}
