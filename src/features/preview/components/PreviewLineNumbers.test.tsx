import { cleanup, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatPreviewLineNumber,
  PreviewLineNumbers,
  previewLineGutterDigits,
} from "./PreviewLineNumbers";

function TestHost() {
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  return (
    <section ref={setPane} className="preview-pane preview-pane--line-numbers">
      {pane && root ? (
        <PreviewLineNumbers root={root} scrollRoot={pane} revision={1} />
      ) : null}
      <article ref={setRoot} className="preview-document">
        <div className="preview-document__body">
          <div className="preview-heading">
            <h1 data-source-line="12">Title</h1>
          </div>
          <p data-source-line="20">Body</p>
          <p data-source-line="99999999">Huge</p>
          <p data-source-line="not-a-line">Junk</p>
        </div>
      </article>
    </section>
  );
}

describe("PreviewLineNumbers helpers", () => {
  it("formats and digit-caps display integers", () => {
    expect(formatPreviewLineNumber(1)).toBe("1");
    expect(formatPreviewLineNumber(12)).toBe("12");
    expect(formatPreviewLineNumber(0)).toBe("1");
    expect(formatPreviewLineNumber(9_999_999)).toBe("999999");
    expect(previewLineGutterDigits(12)).toBe(2);
    expect(previewLineGutterDigits(9_999_999)).toBe(6);
  });
});

describe("PreviewLineNumbers", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders block-start source lines from h* (not wrapper) and clamps forged attrs", async () => {
    const { container } = render(<TestHost />);

    await waitFor(() => {
      const nums = [...container.querySelectorAll(".preview-line-gutter__num")].map(
        (el) => el.textContent,
      );
      expect(nums).toEqual(["12", "20", "999999"]);
    });

    const pane = container.querySelector(".preview-pane");
    const gutter = container.querySelector(".preview-line-gutter");
    const doc = container.querySelector(".preview-document");
    expect(gutter).toHaveAttribute("aria-hidden", "true");
    expect(gutter?.parentElement).toBe(pane);
    expect(doc?.contains(gutter)).toBe(false);
    expect(container.textContent).not.toContain("not-a-line");

    // Heading attr lives on h1; wrapper alone must not invent a label.
    expect(
      container.querySelector(".preview-heading")?.getAttribute("data-source-line"),
    ).toBeNull();
    expect(container.querySelector("h1")?.getAttribute("data-source-line")).toBe("12");
  });
});
