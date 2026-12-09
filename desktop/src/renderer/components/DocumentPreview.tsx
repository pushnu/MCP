import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { DocumentFile } from "../api/bridge";
import { messageOf } from "../api/client";
import { documentFile } from "../api/endpoints";
import type { DocumentItem } from "../api/types";
import { openPdf, renderPage } from "../lib/pdf";
import { Button } from "./Button";
import { Modal } from "./Modal";
import { Notice } from "./Notice";

const PAGE_WIDTH = 560;

type Loaded =
  | { kind: "pdf"; doc: PDFDocumentProxy }
  | { kind: "image"; url: string }
  | { kind: "text"; text: string }
  | { kind: "unsupported" };

/** 파일 형식별로 미리보기 방법을 고른다. 다른 형식은 내보내기로 연다. */
export function previewKind(mimeType: string): "pdf" | "image" | "text" | "unsupported" {
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "image/png" || mimeType === "image/jpeg") return "image";
  if (mimeType === "text/plain") return "text";
  return "unsupported";
}

async function load(file: DocumentFile): Promise<Loaded> {
  const kind = previewKind(file.mimeType);
  if (kind === "pdf") return { kind, doc: await openPdf(file.bytes) };
  if (kind === "image") {
    const blob = new Blob([file.bytes.slice()], { type: file.mimeType });
    return { kind, url: URL.createObjectURL(blob) };
  }
  if (kind === "text") return { kind, text: new TextDecoder("utf-8").decode(file.bytes) };
  return { kind };
}

/**
 * Figma "내 자료 · PDF 미리보기" 창. 파일 내용은 B-09(PREVIEW)로 받아 화면 메모리에만 두고,
 * 창을 닫으면 버린다.
 */
export function DocumentPreview({
  doc,
  onClose,
  onExport,
}: {
  doc: DocumentItem;
  onClose: () => void;
  onExport: (doc: DocumentItem) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    let current: Loaded | null = null;
    documentFile(doc.documentId)
      .then(load)
      .then((l) => {
        current = l;
        if (alive) setLoaded(l);
        else release(l);
      })
      .catch((e: unknown) => {
        if (alive) setError(messageOf(e));
      });
    return () => {
      alive = false;
      if (current !== null) release(current);
    };
  }, [doc.documentId]);

  useEffect(() => {
    if (loaded?.kind !== "pdf" || canvas.current === null) return;
    renderPage(loaded.doc, page, canvas.current, PAGE_WIDTH).catch((e: unknown) => setError(messageOf(e)));
  }, [loaded, page]);

  const pages = loaded?.kind === "pdf" ? loaded.doc.numPages : 1;

  return (
    <Modal title={doc.fileName} onClose={onClose}>
      {loaded?.kind === "pdf" && (
        <div className="row">
          <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            이전 페이지
          </Button>
          <span className="pager" aria-live="polite">
            {page} / {pages}
          </span>
          <Button disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            다음 페이지
          </Button>
        </div>
      )}
      <Notice message={error} />
      {error === null && (
        <div className="sheet preview-sheet">
          {loaded === null && <p className="row-sub">파일을 여는 중이에요.</p>}
          {loaded?.kind === "pdf" && <canvas ref={canvas} aria-label={`${page}쪽`} />}
          {loaded?.kind === "image" && <img className="preview-image" src={loaded.url} alt={doc.title} />}
          {loaded?.kind === "text" && <pre className="preview-text">{loaded.text}</pre>}
          {loaded?.kind === "unsupported" && (
            <>
              <p className="row-sub">이 형식은 미리보기를 지원하지 않아요. 내보내기로 저장한 뒤 열어 주세요.</p>
              <div>
                <Button onClick={() => onExport(doc)}>내보내기</Button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function release(l: Loaded) {
  if (l.kind === "pdf") void l.doc.loadingTask.destroy();
  if (l.kind === "image") URL.revokeObjectURL(l.url);
}
