import { useEffect, useId, type ReactNode } from "react";
import { Button } from "./Button";

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  closeLabel?: string;
}

/** Figma "내 자료 · PDF 미리보기"의 겹쳐 뜨는 창 모양. Esc로 닫는다. */
export function Modal({ title, onClose, children, closeLabel = "닫기" }: Props) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="row">
          <h2 className="modal-title" id={titleId}>
            {title}
          </h2>
          <Button onClick={onClose}>{closeLabel}</Button>
        </div>
        <div className="divider" />
        {children}
      </div>
    </div>
  );
}
