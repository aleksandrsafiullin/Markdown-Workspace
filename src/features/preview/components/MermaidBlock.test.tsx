import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../../infrastructure/localization/init-i18n";
import { MermaidBlock } from "./MermaidBlock";

const renderMock = vi.fn();
const copyImageToClipboard = vi.fn();
const savePreviewMedia = vi.fn();
const svgToPngBlob = vi.fn();
const isTauri = vi.fn(() => false);
const downloadBlob = vi.fn();
const saveFile = vi.fn();
const selectSaveLease = vi.fn();

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: (...args: unknown[]) => renderMock(...args),
  },
}));

vi.mock("../media/clipboard-image", () => ({
  copyImageToClipboard: (...args: unknown[]) => copyImageToClipboard(...args),
}));

vi.mock("../media/svg-to-png", async () => {
  const actual =
    await vi.importActual<typeof import("../media/svg-to-png")>("../media/svg-to-png");
  return {
    ...actual,
    svgToPngBlob: (...args: unknown[]) => svgToPngBlob(...args),
  };
});

vi.mock("../../../application/preview/save-preview-media", () => ({
  savePreviewMedia: (...args: unknown[]) => savePreviewMedia(...args),
}));

vi.mock("../../../infrastructure/tauri/is-tauri", () => ({
  isTauri: () => isTauri(),
}));

vi.mock("../../../infrastructure/browser/browser-download", () => ({
  downloadBlob: (...args: unknown[]) => downloadBlob(...args),
}));

vi.mock("../../../infrastructure/tauri/dialog-adapter", () => ({
  dialogAdapter: {
    openFile: vi.fn(),
    openFolder: vi.fn(),
    saveFile: (...args: unknown[]) => saveFile(...args),
  },
}));

vi.mock("../../../infrastructure/tauri/document-io-adapter", () => ({
  testOnlyResolvePath: vi.fn(async (path: string) => path),
  selectSaveLease: (...args: unknown[]) => selectSaveLease(...args),
}));

/** Mermaid-like SVG: labels live in foreignObject (must survive leave sanitize). */
const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
  <rect width="200" height="100" fill="#111"/>
  <foreignObject x="10" y="10" width="60" height="24">
    <div xmlns="http://www.w3.org/1999/xhtml">User</div>
  </foreignObject>
  <style>.node{fill:#ccc}</style>
</svg>`;

async function renderReadyBlock(source = "flowchart LR\nA-->B", svg = SAMPLE_SVG) {
  renderMock.mockResolvedValue({ svg });
  const view = render(
    <I18nextProvider i18n={i18n}>
      <MermaidBlock source={source} />
    </I18nextProvider>,
  );
  await waitFor(() => {
    expect(screen.getByTestId("mermaid-copy")).toBeTruthy();
  });
  return view;
}

describe("MermaidBlock", () => {
  beforeAll(async () => {
    await initI18n("en");
  });

  beforeEach(() => {
    renderMock.mockReset();
    copyImageToClipboard.mockReset();
    savePreviewMedia.mockReset();
    svgToPngBlob.mockReset();
    isTauri.mockReset();
    isTauri.mockReturnValue(false);
    downloadBlob.mockReset();
    saveFile.mockReset();
    selectSaveLease.mockReset();
    selectSaveLease.mockResolvedValue({
      leaseId: "test-lease",
      displayPath: "/tmp/diagram.svg",
    });
    document.documentElement.dataset.theme = "light";
  });

  afterEach(() => {
    cleanup();
  });

  it("renders Mermaid SVG into the diagram host when render succeeds", async () => {
    await renderReadyBlock();
    const diagram = document.querySelector(".mermaid-block__diagram");
    expect(diagram?.innerHTML).toContain("svg");
    expect(diagram?.innerHTML).toContain("User");
    expect(diagram?.innerHTML).toContain("foreignObject");
  });

  it("renders Mermaid multiline labels serialized with HTML-style br tags", async () => {
    const svgWithHtmlBreak = SAMPLE_SVG.replace(
      '<div xmlns="http://www.w3.org/1999/xhtml">User</div>',
      '<div xmlns="http://www.w3.org/1999/xhtml">Line one<br>Line two</div>',
    );
    await renderReadyBlock("flowchart LR\nA[Line one<br/>Line two]", svgWithHtmlBreak);

    const diagram = document.querySelector(".mermaid-block__diagram");
    expect(screen.getByTestId("mermaid-copy")).toBeTruthy();
    expect(diagram?.innerHTML).toContain("Line one");
    expect(diagram?.innerHTML).toContain("Line two");
  });

  it("shows an error state when Mermaid render fails", async () => {
    renderMock.mockRejectedValue(new Error("Parse error"));

    render(
      <I18nextProvider i18n={i18n}>
        <MermaidBlock source="not valid mermaid {{{" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/could not be rendered/i)).toBeTruthy();
    });
    expect(screen.getByText(/not valid mermaid/i)).toBeTruthy();
  });

  it("rejects oversized and config-mutating Mermaid sources before render", async () => {
    const oversized = "A".repeat(64 * 1024 + 1);
    render(
      <I18nextProvider i18n={i18n}>
        <MermaidBlock source={oversized} />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText(/could not be rendered/i)).toBeTruthy();
    });
    expect(renderMock).not.toHaveBeenCalled();

    cleanup();
    renderMock.mockReset();
    render(
      <I18nextProvider i18n={i18n}>
        <MermaidBlock source="%%{init: { securityLevel: 'loose' }}\nflowchart LR\nA-->B" />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText(/could not be rendered/i)).toBeTruthy();
    });
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("copies hi-res PNG to clipboard (paste-as-image for Office/Notes)", async () => {
    const pngBlob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    svgToPngBlob.mockResolvedValue({ ok: true, blob: pngBlob });
    copyImageToClipboard.mockResolvedValue({ kind: "copied" });

    await renderReadyBlock();
    await userEvent.click(screen.getByTestId("mermaid-copy"));

    await waitFor(() => {
      expect(svgToPngBlob).toHaveBeenCalled();
      expect(copyImageToClipboard).toHaveBeenCalledWith({ png: pngBlob });
      expect(screen.getByTestId("mermaid-copy")).toHaveTextContent("Copied");
    });
    const [, opts] = svgToPngBlob.mock.calls[0] as [
      string,
      { minEdge?: number; background?: string; scale?: number },
    ];
    expect(opts.minEdge).toBeGreaterThanOrEqual(2048);
    expect(opts.background).toBeTruthy();
  });

  it("shows in-component copy failure when PNG raster or clipboard fails", async () => {
    svgToPngBlob.mockResolvedValue({ ok: false, kind: "canvasFailed" });

    await renderReadyBlock();
    await userEvent.click(screen.getByTestId("mermaid-copy"));

    await waitFor(() => {
      expect(screen.getByTestId("mermaid-action-error")).toHaveTextContent(
        /could not copy diagram/i,
      );
    });
    expect(copyImageToClipboard).not.toHaveBeenCalled();
  });

  it("shows in-component copy failure when leave SVG cannot be prepared", async () => {
    renderMock.mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    });
    // script-only SVG fails closed in sanitizePreviewSvg → error phase, no copy button
    render(
      <I18nextProvider i18n={i18n}>
        <MermaidBlock source="flowchart LR\nA-->B" />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.queryByTestId("mermaid-copy")).toBeNull();
    });
  });

  it("saves SVG only via frozen savePreviewMedia on web", async () => {
    savePreviewMedia.mockResolvedValue({ kind: "saved", via: "download" });

    await renderReadyBlock();
    await userEvent.click(screen.getByTestId("mermaid-save"));

    await waitFor(() => {
      expect(savePreviewMedia).toHaveBeenCalledTimes(1);
    });
    const [input, deps] = savePreviewMedia.mock.calls[0] as [
      {
        blob: Blob;
        mediaKind: string;
        defaultName: string;
        filters: readonly { extensions: string[] }[];
      },
      { isTauri: () => boolean },
    ];
    expect(input.mediaKind).toBe("svg");
    expect(input.defaultName).toBe("mermaid-diagram.svg");
    expect(input.blob.type).toContain("svg");
    expect(input.filters.every((f) => f.extensions.includes("svg"))).toBe(true);
    expect(input.filters.some((f) => f.extensions.includes("png"))).toBe(false);
    expect(deps.isTauri()).toBe(false);

    const text = await input.blob.text();
    expect(text).not.toContain("foreignObject");
    expect(text).not.toContain("<style");
  });

  it("silently ignores cancelled native Save As", async () => {
    isTauri.mockReturnValue(true);
    savePreviewMedia.mockResolvedValue({ kind: "cancelled" });

    await renderReadyBlock();
    await userEvent.click(screen.getByTestId("mermaid-save"));

    await waitFor(() => {
      expect(savePreviewMedia).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("mermaid-action-error")).toBeNull();
  });

  it("saves SVG when native dialog returns a path", async () => {
    isTauri.mockReturnValue(true);
    selectSaveLease.mockResolvedValue({
      leaseId: "test-lease",
      displayPath: "/tmp/diagram.svg",
    });
    savePreviewMedia.mockResolvedValue({
      kind: "saved",
      via: "native",
      path: "/tmp/diagram.svg",
    });

    await renderReadyBlock();
    await userEvent.click(screen.getByTestId("mermaid-save"));

    await waitFor(() => {
      expect(savePreviewMedia).toHaveBeenCalledTimes(1);
    });
    const [input] = savePreviewMedia.mock.calls[0] as [
      { mediaKind: string; defaultName: string; blob: Blob },
    ];
    expect(input.mediaKind).toBe("svg");
    expect(input.defaultName).toBe("mermaid-diagram.svg");
    const text = await input.blob.text();
    expect(text).not.toContain("foreignObject");
  });

  it("shows in-component save failure without toasting cancel", async () => {
    savePreviewMedia.mockResolvedValue({
      kind: "failed",
      messageKey: "preview.media.saveNotWired",
    });

    await renderReadyBlock();
    await userEvent.click(screen.getByTestId("mermaid-save"));

    await waitFor(() => {
      expect(screen.getByTestId("mermaid-action-error")).toHaveTextContent(
        /could not save diagram/i,
      );
    });
  });
});
