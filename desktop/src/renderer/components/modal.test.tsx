// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Modal } from "./Modal";

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        열기
      </button>
      <button type="button">뒤의 버튼</button>
      {open && (
        <Modal title="문서 정보" onClose={() => setOpen(false)}>
          <button type="button">안의 버튼</button>
        </Modal>
      )}
    </>
  );
}

describe("겹쳐 뜨는 창", () => {
  it("열리면 창 안으로 포커스를 옮기고 Tab이 창 밖으로 나가지 않는다", async () => {
    render(<Opener />);
    await userEvent.click(screen.getByRole("button", { name: "열기" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);

    for (let i = 0; i < 4; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await userEvent.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("닫히면 연 버튼으로 포커스를 돌려준다", async () => {
    render(<Opener />);
    const opener = screen.getByRole("button", { name: "열기" });
    await userEvent.click(opener);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
