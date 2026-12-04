import { useEffect, useRef, useState } from "react";
import { getDocument, PDFWorker, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import PdfWorkerPort from "pdfjs-dist/build/pdf.worker.min.mjs?worker";

export default function PdfDocumentPreview({ bytes }: { bytes: ArrayBuffer }): React.JSX.Element {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [renderedPage, setRenderedPage] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let active = true;
    let port: Worker | undefined;
    let worker: PDFWorker | undefined;
    let task: ReturnType<typeof getDocument> | undefined;

    async function open(): Promise<void> {
      try {
        port = new PdfWorkerPort();
        worker = PDFWorker.create({ port });
        const assets = new URL("pdf-resources/", window.location.href);
        task = getDocument({
          data: new Uint8Array(bytes.slice(0)),
          worker,
          cMapUrl: new URL("cmaps/", assets).href,
          standardFontDataUrl: new URL("standard_fonts/", assets).href,
          wasmUrl: new URL("wasm/", assets).href,
          iccUrl: new URL("iccs/", assets).href,
          maxImageSize: 40_000_000,
          canvasMaxAreaInBytes: 64_000_000
        });
        const result = await task.promise;
        if (active) setDocument(result);
      } catch (problem) {
        if (!active) return;
        setError(
          problem instanceof Error && problem.name === "PasswordException"
            ? "암호가 설정된 PDF예요. 해당 프로그램에서 암호를 입력해 열어 주세요."
            : "PDF를 읽을 수 없어요. 파일을 확인해 주세요."
        );
      }
    }
    void open();
    return () => {
      active = false;
      const release = (): void => {
        worker?.destroy();
        port?.terminate();
      };
      if (task)
        void task
          .destroy()
          .catch(() => undefined)
          .finally(release);
      else release();
    };
  }, [bytes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !document) return;
    let active = true;
    let task: RenderTask | undefined;

    async function renderPage(pdf: PDFDocumentProxy, target: HTMLCanvasElement): Promise<void> {
      try {
        const item = await pdf.getPage(page);
        if (!active) return;
        const original = item.getViewport({ scale: 1 });
        const scale = Math.min(1400 / original.width, 2200 / original.height, 2.5);
        const viewport = item.getViewport({ scale });
        target.width = Math.max(1, Math.ceil(viewport.width));
        target.height = Math.max(1, Math.ceil(viewport.height));
        task = item.render({ canvas: target, viewport });
        await task.promise;
        if (active) setRenderedPage(page);
      } catch {
        if (active) setError("이 PDF 페이지를 표시할 수 없어요.");
      }
    }
    void renderPage(document, canvas);
    return () => {
      active = false;
      task?.cancel();
    };
  }, [document, page]);

  if (error)
    return (
      <p className="settings-error" role="alert">
        {error}
      </p>
    );
  if (!document)
    return (
      <p className="workspace-description" role="status">
        PDF를 여는 중이에요.
      </p>
    );

  return (
    <div className="pdf-preview">
      <nav className="preview-controls" aria-label="PDF 페이지">
        <button
          className="secondary-button"
          type="button"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          이전 페이지
        </button>
        <span aria-live="polite">
          {page} / {document.numPages}
        </span>
        <button
          className="secondary-button"
          type="button"
          disabled={page === document.numPages}
          onClick={() => setPage(page + 1)}
        >
          다음 페이지
        </button>
      </nav>
      {renderedPage !== page && (
        <p className="workspace-description" role="status">
          페이지를 불러오는 중이에요.
        </p>
      )}
      <div className="preview-scroll">
        <canvas
          ref={canvasRef}
          hidden={renderedPage !== page}
          role="img"
          aria-label={page + "페이지"}
        />
      </div>
    </div>
  );
}
