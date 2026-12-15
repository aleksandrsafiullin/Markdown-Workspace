import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getFocusableElements, useFocusTrap } from "./focus-trap";

function TrapHarness({
  onEscape,
  enabled = true,
}: {
  readonly onEscape?: () => void;
  readonly enabled?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(containerRef, {
    enabled,
    onEscape,
    initialFocusRef: cancelRef,
  });
  return (
    <div ref={containerRef} data-testid="trap">
      <button type="button">Confirm</button>
      <button ref={cancelRef} type="button">
        Cancel
      </button>
    </div>
  );
}

describe("focus-trap", () => {
  afterEach(() => {
    cleanup();
  });

  it("lists focusable elements and skips tabindex=-1", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <button>A</button>
      <button disabled>B</button>
      <button tabindex="-1">C</button>
      <input />
    `;
    expect(getFocusableElements(root).map((el) => el.tagName)).toEqual([
      "BUTTON",
      "INPUT",
    ]);
  });

  it("focuses initial control and wraps Tab at edges", () => {
    render(<TrapHarness />);
    const confirm = screen.getByRole("button", { name: "Confirm" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab" });
    expect(confirm).toHaveFocus();

    confirm.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(cancel).toHaveFocus();
  });

  it("invokes onEscape and restores opener focus on unmount", () => {
    const opener = document.createElement("button");
    opener.textContent = "Opener";
    document.body.appendChild(opener);
    opener.focus();

    const onEscape = vi.fn();
    const { unmount } = render(<TrapHarness onEscape={onEscape} />);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);

    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("does not re-steal focus when onEscape identity changes", () => {
    const onEscapeA = vi.fn();
    const onEscapeB = vi.fn();
    const { rerender } = render(<TrapHarness onEscape={onEscapeA} />);
    const confirm = screen.getByRole("button", { name: "Confirm" });
    confirm.focus();
    expect(confirm).toHaveFocus();

    rerender(<TrapHarness onEscape={onEscapeB} />);
    expect(confirm).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onEscapeA).not.toHaveBeenCalled();
    expect(onEscapeB).toHaveBeenCalledTimes(1);
  });
});
