import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { DocumentInfo, DocumentsApi, OfficePreviewFormat } from "../../../shared/documents";

type PreviewState =
  | { kind: "loading" }
  | { kind: "image" | "audio" | "video"; url: string }
  | { kind: "pdf"; bytes: ArrayBuffer }
  | { kind: "office"; format: OfficePreviewFormat; bytes: ArrayBuffer }
  | { kind: "text"; text: string }
  | { kind: "error"; message: string };

const loadError = "파일을 미리 볼 수 없어요. 다시 시도해 주세요.";
const mediaError = "이 파일에 사용된 오디오 또는 동영상 형식을 재생할 수 없어요.";
const PdfPreview = lazy(() => import("./PdfDocumentPreview"));
const OfficePreview = lazy(() => import("./OfficeDocumentPreview"));

export default function DocumentPreview({
  file,
  load,
  onClose
}: {
  file: DocumentInfo;
  load: DocumentsApi["preview"];
  onClose: () => void;
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  const [content, setContent] = useState<PreviewState>({ kind: "loading" });

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    async function read(): Promise<void> {
      try {
        const result = await load(file.id);
        if (!active) return;
        if (result.status !== "ok") {
          setContent({
            kind: "error",
            message: result.status === "error" ? result.message : loadError
          });
        } else if ("mime" in result.data) {
          objectUrl = URL.createObjectURL(
            new Blob([result.data.bytes], { type: result.data.mime })
          );
          setContent({ kind: result.data.kind, url: objectUrl });
        } else {
          setContent(result.data);
        }
      } catch {
        if (active) setContent({ kind: "error", message: loadError });
      }
    }
    void read();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.id, load]);

  function close(): void {
    dialog.current?.close();
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      className="document-preview"
      aria-labelledby="document-preview-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className="document-preview-header">
        <h2 id="document-preview-title">{file.name}</h2>
        <button className="secondary-button" type="button" onClick={close}>
          닫기
        </button>
      </header>
      <div className="document-preview-body">
        {content.kind === "loading" && (
          <p className="workspace-description" role="status">
            미리보기를 여는 중이에요.
          </p>
        )}
        {content.kind === "error" && (
          <p className="settings-error" role="alert">
            {content.message}
          </p>
        )}
        {content.kind === "image" && (
          <img
            src={content.url}
            alt={file.name}
            onError={() => setContent({ kind: "error", message: "이미지를 표시할 수 없어요." })}
          />
        )}
        {content.kind === "audio" && (
          <audio
            controls
            src={content.url}
            onError={() => setContent({ kind: "error", message: mediaError })}
          />
        )}
        {content.kind === "video" && (
          <video
            controls
            src={content.url}
            onError={() => setContent({ kind: "error", message: mediaError })}
          />
        )}
        {content.kind === "text" && (
          <pre tabIndex={0}>{content.text || "빈 텍스트 파일이에요."}</pre>
        )}
        {(content.kind === "pdf" || content.kind === "office") && (
          <Suspense
            fallback={
              <p className="workspace-description" role="status">
                문서를 여는 중이에요.
              </p>
            }
          >
            {content.kind === "pdf" ? (
              <PdfPreview bytes={content.bytes} />
            ) : (
              <OfficePreview bytes={content.bytes} format={content.format} />
            )}
          </Suspense>
        )}
      </div>
    </dialog>
  );
}
