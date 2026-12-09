import { useEffect, useState } from "react";
import { messageOf } from "../api/client";
import { getDocument } from "../api/endpoints";
import type { DocumentDetail, DocumentItem } from "../api/types";
import { docTypeLabel } from "../lib/labels";
import { formatSize, formatStamp } from "../lib/time";
import { Modal } from "./Modal";
import { Notice } from "./Notice";

const INTEGRITY: Record<DocumentDetail["integrity"], { label: string; badge: string }> = {
  OK: { label: "이상 없음", badge: "badge badge-ok" },
  FAILED: { label: "손상됨", badge: "badge badge-warn" },
  NOT_CHECKED: { label: "확인 안 함", badge: "badge badge-muted" },
};

/**
 * 내 자료의 문서 정보(B-06). 열 때마다 암호문 무결성도 검사한다(verify=true).
 * Figma에 없는 창이라 미리보기 창과 같은 모양을 쓴다.
 */
export function DocumentInfo({ doc, onClose }: { doc: DocumentItem; onClose: () => void }) {
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getDocument(doc.documentId)
      .then((d) => !cancelled && setDetail(d))
      .catch((e) => !cancelled && setError(messageOf(e)));
    return () => {
      cancelled = true;
    };
  }, [doc.documentId]);

  const integrity = detail === null ? null : INTEGRITY[detail.integrity];
  const versions = detail === null ? [] : [...detail.versions].sort((a, b) => b.version - a.version);

  return (
    <Modal title={doc.fileName} onClose={onClose}>
      <Notice message={error} />
      {detail === null && error === null && <p className="card-desc">문서를 확인하고 있어요.</p>}
      {detail !== null && integrity !== null && (
        <>
          <div className="kv-list">
            <div className="kv">
              <span className="kv-key">종류</span>
              <span className="kv-value">{docTypeLabel(detail.docType)}</span>
            </div>
            <div className="kv">
              <span className="kv-key">무결성</span>
              <span className={integrity.badge}>{integrity.label}</span>
            </div>
            {detail.issuedAt !== null && (
              <div className="kv">
                <span className="kv-key">발급일</span>
                <span className="kv-value">{detail.issuedAt}</span>
              </div>
            )}
            {detail.expiresAt !== null && (
              <div className="kv">
                <span className="kv-key">만료일</span>
                <span className="kv-value">{detail.expiresAt}</span>
              </div>
            )}
            {detail.tags.length > 0 && (
              <div className="kv">
                <span className="kv-key">태그</span>
                <span className="kv-value">{detail.tags.join(", ")}</span>
              </div>
            )}
            <div className="kv">
              <span className="kv-key">개인정보</span>
              <span className="kv-value">
                {detail.linkedProfileFieldIds.length === 0
                  ? "이 문서를 근거로 한 항목 없음"
                  : `${detail.linkedProfileFieldIds.length}개 항목`}
              </span>
            </div>
            <div className="kv">
              <span className="kv-key">처음 보관</span>
              <span className="kv-value">{formatStamp(detail.createdAt)}</span>
            </div>
          </div>
          {detail.integrity === "FAILED" && (
            <Notice message="보관한 파일이 손상되어 서류 준비와 작성에 쓰지 않아요. 원본 파일로 새 버전을 올려 주세요." />
          )}
          <div className="divider" />
          <h3 className="card-title">버전 이력</h3>
          <ul className="version-list">
            {versions.map((v) => (
              <li key={v.version} className="version-row">
                <span className="row-title">
                  버전 {v.version}
                  {v.version === detail.currentVersion && <span className="badge badge-ok">현재</span>}
                </span>
                <span className="row-sub">
                  {formatSize(v.sizeBytes)} · {formatStamp(v.createdAt)}
                  {v.note !== null && ` · ${v.note}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
