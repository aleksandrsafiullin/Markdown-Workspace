import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { PreviewPane } from "./PreviewPane";
import { PREVIEW_SOURCE_LINE_ACTIVE_CLASS } from "./usePreviewSourceHighlight";

const previewResult = {
  hast: {
    type: "root" as const,
    children: [
      {
        type: "element" as const,
        tagName: "h1",
        properties: { dataSourceLine: "1", id: "title" },
        children: [{ type: "text" as const, value: "Title" }],
      },
      {
        type: "element" as const,
        tagName: "p",
        properties: { dataSourceLine: "3" },
        children: [
          { type: "text" as const, value: "Hello " },
          {
            type: "element" as const,
            tagName: "a",
            properties: { href: "#x" },
            children: [{ type: "text" as const, value: "link" }],
          },
        ],
      },
      {
        type: "element" as const,
        tagName: "p",
        properties: { dataSourceLine: "8" },
        children: [{ type: "text" as const, value: "Tail" }],
      },
    ],
  },
  sourceMap: [] as const,
  diagnostics: [] as const,
};

vi.mock("./usePreviewRender", () => ({
  usePreviewRender: () => ({
    result: previewResult,
    isLoading: false,
    error: null,
  }),
}));

vi.mock("./useScrollSync", () => ({
  useScrollSync: () => undefined,
}));

function Harness({
  highlightLine,
  onSourceLineActivate,
}: {
  readonly highlightLine: number | null;
  readonly onSourceLineActivate?: (line: number) => void;
}) {
  const editorScrollRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLElement | null>(null);
  return (
    <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
      <PreviewPane
        documentId="doc-1"
        markdown="# Title\n\nHello\n\n\n\n\nTail"
        documentPath={null}
        editorLine={1}
        highlightLine={highlightLine}
        editorScrollRef={editorScrollRef}
        previewScrollRef={previewScrollRef}
        onSourceLineActivate={onSourceLineActivate}
        enabled
      />
    </AppProviders>
  );
}

describe("PreviewPane source highlight (SYNC-04)", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("applies preview-source-line--active to nearest host ≤ highlightLine", async () => {
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <Harness highlightLine={5} />
      </I18nextProvider>,
    );

    const pane = await screen.findByRole("region", { name: /preview/i });
    await waitFor(() => {
      expect(pane.querySelector("p")).not.toBeNull();
    });

    await waitFor(() => {
      const active = pane.querySelector(`.${PREVIEW_SOURCE_LINE_ACTIVE_CLASS}`);
      expect(active?.tagName).toBe("P");
      expect(active?.getAttribute("data-source-line")).toBe("3");
    });

    rerender(
      <I18nextProvider i18n={i18n}>
        <Harness highlightLine={8} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      const active = pane.querySelector(`.${PREVIEW_SOURCE_LINE_ACTIVE_CLASS}`);
      expect(active?.getAttribute("data-source-line")).toBe("8");
    });
  });

  it("activates source line on heading text but not on links", async () => {
    const onActivate = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <Harness highlightLine={null} onSourceLineActivate={onActivate} />
      </I18nextProvider>,
    );

    const pane = await screen.findByRole("region", { name: /preview/i });
    await waitFor(() => {
      expect(pane.querySelector("h1")).not.toBeNull();
    });

    // Click heading text (attr on h*, wrapper is .preview-heading)
    fireEvent.click(pane.querySelector("h1")!);
    expect(onActivate).toHaveBeenCalledWith(1);

    onActivate.mockClear();
    fireEvent.click(pane.querySelector("a")!);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("skips source-line activate when preview has a non-collapsed selection (EPX-02)", async () => {
    const onActivate = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <Harness highlightLine={null} onSourceLineActivate={onActivate} />
      </I18nextProvider>,
    );

    const pane = await screen.findByRole("region", { name: /preview/i });
    await waitFor(() => {
      expect(pane.querySelector("h1")).not.toBeNull();
    });

    const heading = pane.querySelector("h1")!;
    const text = heading.firstChild;
    expect(text).not.toBeNull();

    const getSelection = vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: text,
      focusNode: text,
    } as unknown as Selection);

    fireEvent.click(heading);
    expect(onActivate).not.toHaveBeenCalled();

    getSelection.mockReturnValue({
      isCollapsed: true,
      rangeCount: 1,
      anchorNode: text,
      focusNode: text,
    } as unknown as Selection);

    fireEvent.click(heading);
    expect(onActivate).toHaveBeenCalledWith(1);

    getSelection.mockRestore();
  });

  it("EPX-03: click is a no-op when onSourceLineActivate is undefined", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <Harness highlightLine={null} />
      </I18nextProvider>,
    );

    const pane = await screen.findByRole("region", { name: /preview/i });
    await waitFor(() => {
      expect(pane.querySelector("h1")).not.toBeNull();
    });

    fireEvent.click(pane.querySelector("h1")!);
    expect(pane.querySelector(`.${PREVIEW_SOURCE_LINE_ACTIVE_CLASS}`)).toBeNull();
  });
});
