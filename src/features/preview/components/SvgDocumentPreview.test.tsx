import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { initI18n, i18n } from "../../../infrastructure/localization/init-i18n";
import { SvgDocumentPreview } from "./SvgDocumentPreview";

const BENIGN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#0a0"/><circle cx="20" cy="20" r="8" fill="#fff"/></svg>';

function renderPreview(
  props: Partial<ComponentProps<typeof SvgDocumentPreview>> & {
    readonly source: string;
  },
) {
  return render(
    <I18nextProvider i18n={i18n}>
      <SvgDocumentPreview enabled displayName="sample.svg" {...props} />
    </I18nextProvider>,
  );
}

describe("SvgDocumentPreview", () => {
  beforeAll(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("renders sanitized SVG graphic for valid source", async () => {
    const { container } = renderPreview({ source: BENIGN_SVG });

    await waitFor(() => {
      expect(
        container.querySelector(".svg-document-preview__graphic svg"),
      ).toBeTruthy();
    });
    expect(screen.queryByRole("status")).toBeNull();
    const graphic = container.querySelector(".svg-document-preview__graphic");
    expect(graphic).toHaveAttribute("aria-label", "sample.svg");
  });

  it("updates the graphic when source changes", async () => {
    const { container, rerender } = renderPreview({ source: BENIGN_SVG });

    await waitFor(() => {
      expect(container.querySelector("rect")).toBeTruthy();
    });

    rerender(
      <I18nextProvider i18n={i18n}>
        <SvgDocumentPreview
          enabled
          displayName="sample.svg"
          source={
            '<svg xmlns="http://www.w3.org/2000/svg"><ellipse cx="10" cy="10" rx="5" ry="3" fill="red"/></svg>'
          }
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector("ellipse")).toBeTruthy();
    });
    expect(container.querySelector("rect")).toBeNull();
  });

  it("shows invalid error UI for empty / non-SVG source", async () => {
    renderPreview({ source: "not svg at all" });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(/could not be displayed/i);
    });
    expect(document.querySelector(".svg-document-preview__graphic svg")).toBeNull();
  });

  it("shows blocked error UI for entity-bomb SVG (sanitize null)", async () => {
    renderPreview({
      source:
        '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>',
    });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(/blocked|security/i);
    });
    expect(document.querySelector(".svg-document-preview__graphic svg")).toBeNull();
  });

  it("strips script from malicious SVG and still shows geometry (LOCK A reuse)", async () => {
    // sanitizePreviewSvg strips <script> and returns cleaned SVG — not null.
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      "<script>alert(1)</script>",
      '<rect width="10" height="10" fill="blue"/>',
      "</svg>",
    ].join("");

    const { container } = renderPreview({ source: dirty });

    await waitFor(() => {
      expect(container.querySelector("rect")).toBeTruthy();
    });
    expect(container.innerHTML).not.toMatch(/<script/i);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("strips embedded <image> (LOCK A known degradation; PREVIEW_POLICY as-is)", async () => {
    const withImage = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
      '<image href="https://evil.example/x.png" width="10" height="10"/>',
      '<rect width="10" height="10" fill="green"/>',
      "</svg>",
    ].join("");

    const { container } = renderPreview({ source: withImage });

    await waitFor(() => {
      expect(container.querySelector("rect")).toBeTruthy();
    });
    expect(container.querySelector("image")).toBeNull();
  });

  it("strips document styles and foreignObject so SVG cannot restyle app chrome", async () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      "<style>body{display:none}</style>",
      '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">label</div></foreignObject>',
      '<rect width="10" height="10" fill="green"/>',
      "</svg>",
    ].join("");
    const { container } = renderPreview({ source: dirty });
    await waitFor(() => {
      expect(container.querySelector("rect")).toBeTruthy();
    });
    expect(container.querySelector("style")).toBeNull();
    expect(container.querySelector("foreignObject, foreignobject")).toBeNull();
  });

  it("does not sanitize or show content when disabled", async () => {
    const { container } = renderPreview({ source: BENIGN_SVG, enabled: false });

    // Debounce window — still must stay empty / hidden.
    await waitFor(() => {
      expect(container.querySelector("section")).toHaveAttribute("hidden");
    });
    expect(container.querySelector("svg")).toBeNull();
  });
});
