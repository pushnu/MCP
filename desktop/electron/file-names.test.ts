import { describe, expect, it } from "vitest";
import { safeFileName } from "./file-names";

describe("safeFileName", () => {
  it.each([
    ["김로비_이력서.pdf", "김로비_이력서.pdf"],
    ["C:\\Users\\x\\보고서.docx", "보고서.docx"],
    ["../../etc/passwd", "passwd"],
    ['a:b*c?"d<e>f|g.txt', "a_b_c__d_e_f_g.txt"],
    ["  .숨김.txt.  ", "숨김.txt"],
    ["", "document"],
    ["...", "document"],
    [42, "document"],
  ])("%s → %s", (raw, name) => {
    expect(safeFileName(raw)).toBe(name);
  });

  it("너무 긴 이름은 150자로 자른다", () => {
    expect(safeFileName(`${"가".repeat(200)}.pdf`)).toHaveLength(150);
  });
});
