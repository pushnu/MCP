import { useEffect, useState } from "react";
import type { OfficePreviewFormat } from "../../../shared/documents";
import { readOfficePreview, type OfficePart } from "./officePreview";

export default function OfficeDocumentPreview({
  bytes,
  format
}: {
  bytes: ArrayBuffer;
  format: OfficePreviewFormat;
}): React.JSX.Element {
  const [parts, setParts] = useState<OfficePart[]>();
  const [partIndex, setPartIndex] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        setParts(readOfficePreview(bytes, format));
      } catch {
        setError(true);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [bytes, format]);

  if (!parts && !error)
    return (
      <p className="workspace-description" role="status">
        문서를 여는 중이에요.
      </p>
    );
  const selected = parts?.[partIndex];
  if (error || !selected)
    return (
      <p className="settings-error" role="alert">
        문서 내용을 읽을 수 없어요.
      </p>
    );

  return (
    <div className="office-preview">
      <div className="preview-controls">
        <p className="workspace-description">
          {format === "xlsx"
            ? "시트별로 최대 1,000행과 64열의 값을 보여줘요."
            : "문서의 텍스트를 보여줘요."}
        </p>
        {parts && parts.length > 1 && (
          <select
            aria-label="볼 부분"
            value={partIndex}
            onChange={(event) => setPartIndex(Number(event.currentTarget.value))}
          >
            {parts.map((item, index) => (
              <option key={index} value={index}>
                {item.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {"rows" in selected ? (
        <div className="preview-scroll" tabIndex={0}>
          {selected.rows.length ? (
            <table aria-label={selected.label}>
              <tbody>
                {selected.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    <th scope="row">{rowIndex + 1}</th>
                    {row.map((value, column) => (
                      <td key={column}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="workspace-description">시트가 비어 있어요.</p>
          )}
        </div>
      ) : (
        <pre tabIndex={0}>{selected.text.trim() ? selected.text : "표시할 텍스트가 없어요."}</pre>
      )}
    </div>
  );
}
