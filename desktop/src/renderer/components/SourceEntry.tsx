import { useState } from "react";
import { messageOf } from "../api/client";
import { createFileSource, createTextSource } from "../api/endpoints";
import { Button } from "./Button";
import { Modal } from "./Modal";
import { Notice } from "./Notice";

type Kind = "MAIL" | "NOTICE";

/** C-01: Gmail이 아닌 메일·공지를 붙여넣거나 파일로 등록한다. 등록되면 출처 ID를 넘긴다. */
export function SourceEntryCard({ onCreated }: { onCreated: (sourceId: string, alreadyExists: boolean) => void }) {
  const [pasting, setPasting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function fromFile(kind: Kind) {
    setBusy(true);
    setError(null);
    try {
      const r = await createFileSource(kind);
      if (r !== null) onCreated(r.sourceId, r.alreadyExists);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="row">
        <div className="row-info">
          <p className="card-title-sm">메일·공지 직접 넣기</p>
          <p className="row-sub" style={{ fontSize: 13 }}>
            Gmail에 없는 안내문은 붙여넣거나 파일(.eml, .txt, .pdf, .docx)로 넣어요.
          </p>
        </div>
        <div className="actions">
          <Button onClick={() => setPasting(true)} disabled={busy}>
            붙여넣기
          </Button>
          <Button onClick={() => void fromFile("MAIL")} disabled={busy}>
            메일 파일
          </Button>
          <Button onClick={() => void fromFile("NOTICE")} disabled={busy}>
            공지 파일
          </Button>
        </div>
      </div>
      <Notice message={error} />
      {pasting && (
        <PasteDialog
          onClose={() => setPasting(false)}
          onCreated={(id, exists) => {
            setPasting(false);
            onCreated(id, exists);
          }}
        />
      )}
    </div>
  );
}

function PasteDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (sourceId: string, alreadyExists: boolean) => void;
}) {
  const [kind, setKind] = useState<Kind>("NOTICE");
  const [title, setTitle] = useState("");
  const [sender, setSender] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (title.trim() === "" || text.trim() === "") {
      setError("제목과 본문을 모두 넣어 주세요.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await createTextSource({
        sourceType: kind === "MAIL" ? "MAIL_TEXT" : "NOTICE_TEXT",
        title: title.trim(),
        text,
        sender: sender.trim() === "" ? undefined : sender.trim(),
      });
      onCreated(r.sourceId, r.alreadyExists);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <Modal title="메일·공지 붙여넣기" onClose={onClose} closeLabel="취소">
      <div className="form">
        <div className="inline-fields">
          <label className="field">
            <span className="field-label">종류</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="NOTICE">공지</option>
              <option value="MAIL">메일</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">보낸 사람·기관 (선택)</span>
            <input className="input" value={sender} maxLength={200} onChange={(e) => setSender(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span className="field-label">제목</span>
          <input className="input" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">본문</span>
          <textarea
            className="input textarea"
            value={text}
            maxLength={100000}
            rows={10}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </div>
      <Notice message={error} />
      <div className="form-actions">
        <Button variant="primary" onClick={() => void submit()} disabled={busy}>
          {busy ? "등록 중" : "등록"}
        </Button>
      </div>
    </Modal>
  );
}
