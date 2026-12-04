import { useState } from "react";
import type { GmailAttachment } from "../../../shared/gmail";

export default function Attachments({ messageId }: { messageId: string }): React.JSX.Element {
  const [files, setFiles] = useState<GmailAttachment[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function run(partId?: string): Promise<void> {
    if (pending) return;
    setError("");
    setMessage("");
    setPending(true);
    try {
      if (partId !== undefined) {
        const result = await window.api.gmail.saveAttachment(messageId, partId);
        if (result.status === "ok") setMessage("첨부파일을 저장했어요.");
        if (result.status === "error" || result.status === "auth-required")
          setError(result.message);
      } else {
        const result = await window.api.gmail.attachments(messageId);
        if (result.status === "ok") setFiles(result.attachments);
        if (result.status === "error" || result.status === "auth-required")
          setError(result.message);
      }
    } catch {
      setError("첨부파일 요청을 처리하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mail-attachments" aria-labelledby="mail-attachments-title">
      <div className="workspace-panel-heading">
        <h2 id="mail-attachments-title">첨부파일{files ? " " + files.length + "개" : ""}</h2>
        {!files && (
          <button
            className="secondary-button"
            type="button"
            disabled={pending}
            onClick={() => void run()}
          >
            {pending ? "확인 중…" : "첨부파일 확인"}
          </button>
        )}
      </div>
      {files?.length === 0 && (
        <p className="workspace-description">이 메일에는 저장할 첨부파일이 없어요.</p>
      )}
      {!!files?.length && (
        <ul className="document-list">
          {files.map((file) => (
            <li key={file.id} className="document-row">
              <strong>{file.name}</strong>
              <button
                type="button"
                className="secondary-button"
                disabled={pending}
                aria-label={file.name + " 저장"}
                onClick={() => void run(file.id)}
              >
                {pending ? "처리 중…" : "저장"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="gmail-status" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="workspace-description" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
