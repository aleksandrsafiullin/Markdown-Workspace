import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SplitPane } from "./SplitPane";

const props = {
  label: "Resize panes",
  editorVisible: true,
  previewVisible: true,
  paneOrder: "editor-preview" as const,
  editor: <div>Source</div>,
  preview: <div>Preview</div>,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SplitPane", () => {
  it("moves with physical arrow keys in RTL and keeps the same editor in single view", () => {
    const { rerender } = render(<SplitPane {...props} />);
    const split = screen.getByRole("separator");
    const source = screen.getByText("Source");
    expect(split.getAttribute("aria-controls")).toBe(source.parentElement?.id);
    split.style.direction = "rtl";
    fireEvent.keyDown(split, { key: "ArrowLeft" });
    expect(split).toHaveAttribute("aria-valuenow", "52");
    fireEvent.keyDown(split, { key: "ArrowRight" });
    expect(split).toHaveAttribute("aria-valuenow", "50");
    for (const [key, attr] of [
      ["Home", "aria-valuemin"],
      ["End", "aria-valuemax"],
    ] as const) {
      fireEvent.keyDown(split, { key });
      expect(split.getAttribute("aria-valuenow")).toBe(split.getAttribute(attr));
    }
    fireEvent.keyDown(split, { key: "Enter" });
    expect(split).toHaveAttribute("aria-valuenow", "50");
    rerender(<SplitPane {...props} editorVisible={false} />);
    expect(screen.queryByRole("separator")).toBeNull();
    expect(source).not.toBeVisible();
    rerender(<SplitPane {...props} />);
    expect(screen.getByText("Source")).toBe(source);
  });

  it("switches to a horizontal divider in a narrow document area", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly resize: (entries: unknown[]) => void) {}
        observe() {
          this.resize([{ contentRect: { width: 390, height: 520 } }]);
        }
        disconnect() {}
      },
    );
    render(<SplitPane {...props} paneOrder="preview-editor" />);
    const split = screen.getByRole("separator");
    expect(split).toHaveAttribute("aria-orientation", "horizontal");
    expect(split.getAttribute("aria-controls")).toBe(
      screen.getByText("Preview").parentElement?.id,
    );
    fireEvent.keyDown(split, { key: "ArrowDown" });
    expect(split).toHaveAttribute("aria-valuenow", "52");
    fireEvent.keyDown(split, { key: "ArrowLeft" });
    expect(split).toHaveAttribute("aria-valuenow", "52");
  });
});
