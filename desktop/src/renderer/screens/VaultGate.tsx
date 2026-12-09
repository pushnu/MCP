import { useState, type FormEvent } from "react";
import { messageOf } from "../api/client";
import { setupVault, unlockVault } from "../api/endpoints";
import { Button } from "../components/Button";
import { Notice } from "../components/Notice";

/**
 * 보관함 최초 설정(A-02)과 잠금 해제(A-03).
 * Figma에는 이 화면이 없어 같은 카드·버튼·입력 모양으로 만들었다.
 */
export function VaultGate({ mode, onDone }: { mode: "setup" | "unlock"; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === "setup") {
      if (password.length < 8) return setError("비밀번호는 8자 이상이어야 해요.");
      if (password !== confirm) return setError("비밀번호 확인이 같지 않아요.");
    }
    setBusy(true);
    try {
      if (mode === "setup") await setupVault(password, confirm);
      else await unlockVault(password);
      setPassword("");
      setConfirm("");
      onDone();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="gate">
      <form className="card" onSubmit={(e) => void submit(e)}>
        <div className="gate-brand">
          <span className="brand-name">RObY</span>
          <span className="brand-sub">로비</span>
        </div>
        <h1 className="card-title">{mode === "setup" ? "내 자료 보관함 만들기" : "보관함 잠금 해제"}</h1>
        <p className="card-desc">
          {mode === "setup"
            ? "보관한 자료는 이 PC에 암호화되어 저장돼요. 비밀번호를 잊으면 자료를 열 수 없어요."
            : "메일·일정·내 자료를 보려면 보관함 비밀번호를 입력해 주세요."}
        </p>
        <label className="field">
          <span className="field-label">비밀번호</span>
          <input
            className="input"
            type="password"
            autoComplete={mode === "setup" ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
        </label>
        {mode === "setup" && (
          <label className="field">
            <span className="field-label">비밀번호 확인</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
        )}
        <Notice message={error} />
        <div className="form-actions">
          <Button variant="primary" type="submit" disabled={busy || password === ""}>
            {mode === "setup" ? "보관함 만들기" : "잠금 해제"}
          </Button>
        </div>
      </form>
    </main>
  );
}
