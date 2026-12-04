import { useEffect, useState } from "react";
import type { DocumentAction, DocumentInfo, DocumentLocation } from "../../../shared/documents";
import DocumentPreview from "./DocumentPreview";

const displayDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });
const sizeFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });
const changeStatus: Record<DocumentAction, string> = {
  trash: "휴지통으로 옮겼어요.",
  restore: "내 자료에 복원했어요.",
  purge: "파일을 영구 삭제했어요."
};

function displaySize(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 ** 2) return sizeFormat.format(bytes / 1024) + " KB";
  return sizeFormat.format(bytes / 1024 ** 2) + " MB";
}

export default function Documents({
  onAdded
}: {
  onAdded: (count: number) => void;
}): React.JSX.Element {
  const api = window.api?.documents;
  const [location, setLocation] = useState<DocumentLocation>("library");
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [preview, setPreview] = useState<DocumentInfo | null>(null);
  const [loading, setLoading] = useState(Boolean(api));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (api) {
      void api
        .list(location)
        .then(
          (result) => {
            if (!active) return;
            if (result.status === "ok") {
              setDocuments(result.data.documents);
              if (result.data.skipped) setError("일부 자료를 읽을 수 없어요.");
            } else if (result.status === "error") setError(result.message);
          },
          () => {
            if (active) setError("자료 목록을 불러오지 못했어요. 화면을 다시 열어 주세요.");
          }
        )
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [api, location]);

  function switchLocation(next: DocumentLocation): void {
    setDocuments([]);
    setError("");
    setMessage("");
    setLoading(Boolean(api));
    setLocation(next);
  }

  async function changeDocument(id: string, action: DocumentAction): Promise<void> {
    if (!api || pending) return;
    setPending(true);
    setMessage("");
    setError("");
    try {
      const result = await api.change(id, action);
      if (result.status === "error") setError(result.message);
      if (result.status === "ok") {
        setDocuments((files) => files.filter((file) => file.id !== id));
        setMessage(changeStatus[action]);
      }
    } catch {
      setError("파일을 처리하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  async function add(): Promise<void> {
    if (!api || pending || loading) return;
    setPending(true);
    setMessage("");
    setError("");
    try {
      const result = await api.add();
      if (result.status === "error") setError(result.message);
      if (result.status === "ok") {
        const { added, failed } = result.data;
        if (added.length) {
          setDocuments((previous) => [...added.slice().reverse(), ...previous]);
          setMessage(added.length + "개 파일을 추가했어요.");
          onAdded(added.length);
        }
        if (failed) setError(failed + "개 파일을 추가하지 못했어요. 파일을 확인해 주세요.");
      }
    } catch {
      setError("파일을 추가하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  async function exportCopy(id: string): Promise<void> {
    if (!api || pending) return;
    setPending(true);
    setMessage("");
    setError("");
    try {
      const result = await api.export(id);
      if (result.status === "ok") setMessage("선택한 위치에 복사본을 저장했어요.");
      if (result.status === "error") setError(result.message);
    } catch {
      setError("파일을 내보내지 못했어요. 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="settings-page" aria-labelledby="documents-title">
      <header className="settings-header">
        <h1 id="documents-title">{location === "trash" ? "휴지통" : "내 자료"}</h1>
        <div className="document-actions">
          {location === "trash" ? (
            <button
              className="secondary-button page-action"
              type="button"
              disabled={pending}
              onClick={() => switchLocation("library")}
            >
              내 자료로 돌아가기
            </button>
          ) : (
            <>
              <button
                className="secondary-button page-action"
                type="button"
                disabled={pending}
                onClick={() => switchLocation("trash")}
              >
                휴지통
              </button>
              <button
                className="primary-button page-action"
                type="button"
                disabled={!api || pending || loading}
                onClick={() => void add()}
              >
                파일 추가
              </button>
            </>
          )}
        </div>
      </header>
      {!api && <p className="desktop-note">파일을 보관하려면 별도 RObY PC 앱 창을 열어 주세요.</p>}
      {error && (
        <p className="settings-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="desktop-note" role="status">
          {message}
        </p>
      )}
      <section className="workspace-panel">
        <h2>{location === "trash" ? "휴지통에 있는 파일" : "보관한 파일"}</h2>
        <p className="workspace-description">
          {location === "trash"
            ? "파일을 내 자료로 복원하거나 영구 삭제할 수 있어요."
            : "추가한 파일은 이 PC에 암호화해 보관하며 원본 파일은 그대로 유지돼요."}
        </p>
        {loading ? (
          <p className="workspace-description" role="status">
            자료를 불러오는 중이에요.
          </p>
        ) : documents.length ? (
          <ul className="document-list">
            {documents.map((file) => (
              <li key={file.id} className="document-row">
                <div>
                  {location === "trash" ? (
                    <strong>{file.name}</strong>
                  ) : (
                    <button
                      className="text-button document-name"
                      type="button"
                      disabled={pending}
                      onClick={() => setPreview(file)}
                    >
                      {file.name}
                    </button>
                  )}
                  <p>
                    {displaySize(file.size)} · {displayDate.format(new Date(file.addedAt))}
                  </p>
                </div>
                <div className="document-actions">
                  {location === "trash" ? (
                    <>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={pending}
                        onClick={() => void changeDocument(file.id, "restore")}
                      >
                        복원
                      </button>
                      <button
                        className="secondary-button remove-button"
                        type="button"
                        disabled={pending}
                        onClick={() => void changeDocument(file.id, "purge")}
                      >
                        영구 삭제
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={pending}
                        onClick={() => setPreview(file)}
                      >
                        미리보기
                      </button>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={pending}
                        onClick={() => void exportCopy(file.id)}
                      >
                        내보내기
                      </button>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={pending}
                        onClick={() => void changeDocument(file.id, "trash")}
                      >
                        휴지통으로 옮기기
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="workspace-description">
            {location === "trash"
              ? "휴지통이 비어 있어요."
              : "보관한 파일이 없어요. 파일 추가로 필요한 자료를 골라 주세요."}
          </p>
        )}
      </section>
      {api && preview && (
        <DocumentPreview
          key={preview.id}
          file={preview}
          load={api.preview}
          onClose={() => setPreview(null)}
        />
      )}
    </main>
  );
}
