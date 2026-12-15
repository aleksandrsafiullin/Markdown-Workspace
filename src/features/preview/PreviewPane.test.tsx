import {
  cleanup,
  render,
  screen,
  waitFor,
  type RenderResult,
} from "@testing-library/react";
import { useEffect, useRef } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders, useAppContext } from "../../app/providers/AppProviders";
import {
  DEFAULT_APP_SETTINGS_V1,
  type AppSettingsV1,
} from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { settingsStore } from "../../infrastructure/persistence/settings-store";
import { PreviewPane } from "./PreviewPane";

const stablePreviewResult = {
  hast: { type: "root" as const, children: [] as unknown[] },
  sourceMap: [] as const,
  diagnostics: [] as const,
};

type PreviewRenderOptions = {
  readonly documentId: string;
  readonly markdown: string;
  readonly showFrontMatter: boolean;
  readonly enabled: boolean;
};

const usePreviewRenderMock = vi.hoisted(() =>
  vi.fn((_options: PreviewRenderOptions) => ({
    result: stablePreviewResult,
    isLoading: false,
    error: null,
  })),
);

vi.mock("./usePreviewRender", () => ({
  usePreviewRender: usePreviewRenderMock,
}));

vi.mock("./useScrollSync", () => ({
  useScrollSync: () => undefined,
}));

function SettingsApplier({ settings }: { readonly settings: AppSettingsV1 }) {
  const { updateSettings } = useAppContext();
  useEffect(() => {
    void updateSettings(settings);
  }, [settings, updateSettings]);
  return null;
}

function Harness({ settings }: { readonly settings: AppSettingsV1 }) {
  const editorScrollRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLElement | null>(null);
  return (
    <AppProviders initialSettings={settings}>
      <SettingsApplier settings={settings} />
      <PreviewPane
        documentId="doc-1"
        markdown="# Hi"
        documentPath={null}
        editorLine={0}
        editorScrollRef={editorScrollRef}
        previewScrollRef={previewScrollRef}
        enabled
      />
    </AppProviders>
  );
}

function renderHarness(settings: AppSettingsV1): RenderResult {
  return render(
    <I18nextProvider i18n={i18n}>
      <Harness settings={settings} />
    </I18nextProvider>,
  );
}

describe("PreviewPane custom CSS", () => {
  beforeEach(async () => {
    await initI18n("en");
    vi.spyOn(settingsStore, "save").mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("applies style tag via textContent when CSS is valid", async () => {
    const css = "p { color: tomato; }";
    renderHarness({
      ...DEFAULT_APP_SETTINGS_V1,
      preview: { ...DEFAULT_APP_SETTINGS_V1.preview, customCss: css },
    });

    const pane = screen.getByRole("region", { name: /preview/i });
    expect(pane).toHaveAttribute("data-custom-css", "active");
    const style = document.getElementById("mw-preview-custom-css");
    expect(style).toBeTruthy();
    expect(pane.contains(style)).toBe(true);
    await waitFor(() => {
      expect(style?.textContent).toBe(css);
    });
  });

  it("does not apply style when CSS is unsafe", () => {
    renderHarness({
      ...DEFAULT_APP_SETTINGS_V1,
      preview: {
        ...DEFAULT_APP_SETTINGS_V1.preview,
        customCss: "body { color: red; }",
      },
    });

    const pane = screen.getByRole("region", { name: /preview/i });
    expect(pane).not.toHaveAttribute("data-custom-css");
    expect(document.getElementById("mw-preview-custom-css")).toBeNull();
  });

  it("removes style when custom CSS is cleared", async () => {
    const css = "em { font-style: italic; }";
    const { unmount } = renderHarness({
      ...DEFAULT_APP_SETTINGS_V1,
      preview: { ...DEFAULT_APP_SETTINGS_V1.preview, customCss: css },
    });
    expect(document.getElementById("mw-preview-custom-css")).toBeTruthy();
    unmount();

    renderHarness({
      ...DEFAULT_APP_SETTINGS_V1,
      preview: { ...DEFAULT_APP_SETTINGS_V1.preview, customCss: "" },
    });
    expect(document.getElementById("mw-preview-custom-css")).toBeNull();
  });
});

describe("PreviewPane typography settings", () => {
  beforeEach(async () => {
    await initI18n("en");
    usePreviewRenderMock.mockClear();
    usePreviewRenderMock.mockImplementation(() => ({
      result: stablePreviewResult,
      isLoading: false,
      error: null,
    }));
    vi.spyOn(settingsStore, "save").mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("updates CSS variables from typography settings without remounting pipeline", async () => {
    const initial: AppSettingsV1 = {
      ...DEFAULT_APP_SETTINGS_V1,
      preview: {
        ...DEFAULT_APP_SETTINGS_V1.preview,
        fontSizePx: 20,
        fontFamily: "serif",
      },
    };
    const { rerender } = renderHarness(initial);

    const pane = screen.getByRole("region", { name: /preview/i });
    expect(pane.style.getPropertyValue("--preview-font-size")).toBe("20px");
    expect(pane.style.getPropertyValue("--preview-font-family")).toContain("Georgia");

    await waitFor(() => {
      expect(usePreviewRenderMock).toHaveBeenCalled();
    });
    const callsAfterMount = usePreviewRenderMock.mock.calls.length;
    const resultAfterMount = usePreviewRenderMock.mock.results[0]?.value.result;
    expect(resultAfterMount).toBe(stablePreviewResult);
    expect(usePreviewRenderMock.mock.calls[0]?.[0]).toMatchObject({
      documentId: "doc-1",
      markdown: "# Hi",
      showFrontMatter: DEFAULT_APP_SETTINGS_V1.preview.showFrontMatter,
      enabled: true,
    });

    const next: AppSettingsV1 = {
      ...initial,
      preview: {
        ...initial.preview,
        fontSizePx: 24,
        fontFamily: "system-mono",
      },
    };
    rerender(
      <I18nextProvider i18n={i18n}>
        <Harness settings={next} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(pane.style.getPropertyValue("--preview-font-size")).toBe("24px");
      expect(pane.style.getPropertyValue("--preview-font-family")).toContain(
        "ui-monospace",
      );
    });

    // Same pane node (not remounted) + stable pipeline result identity.
    expect(screen.getByRole("region", { name: /preview/i })).toBe(pane);
    const callsAfterTypography = usePreviewRenderMock.mock.calls.length;
    expect(callsAfterTypography).toBeGreaterThanOrEqual(callsAfterMount);
    for (const result of usePreviewRenderMock.mock.results) {
      expect(result.value.result).toBe(stablePreviewResult);
    }
    const lastCall = usePreviewRenderMock.mock.calls[callsAfterTypography - 1]?.[0];
    expect(lastCall).toMatchObject({
      documentId: "doc-1",
      markdown: "# Hi",
      showFrontMatter: DEFAULT_APP_SETTINGS_V1.preview.showFrontMatter,
      enabled: true,
    });
    // Typography-only change must not alter pipeline inputs vs first call.
    expect(lastCall).toEqual(usePreviewRenderMock.mock.calls[0]?.[0]);
  });
});

const lineNumberPreviewResult = {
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
        children: [{ type: "text" as const, value: "Hello" }],
      },
      {
        type: "element" as const,
        tagName: "p",
        properties: { dataSourceLine: "99999999" },
        children: [{ type: "text" as const, value: "Forged" }],
      },
    ],
  },
  sourceMap: [] as const,
  diagnostics: [] as const,
};

describe("PreviewPane line numbers gutter", () => {
  beforeEach(async () => {
    await initI18n("en");
    usePreviewRenderMock.mockClear();
    usePreviewRenderMock.mockImplementation(() => ({
      result: lineNumberPreviewResult,
      isLoading: false,
      error: null,
    }));
    vi.spyOn(settingsStore, "save").mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("does not reserve gutter width when preview.lineNumbers is false", async () => {
    renderHarness(DEFAULT_APP_SETTINGS_V1);

    const pane = await screen.findByRole("region", { name: /preview/i });
    const doc = pane.querySelector(".preview-document");
    expect(doc).not.toBeNull();
    expect(pane).not.toHaveClass("preview-pane--line-numbers");
    expect(pane.querySelector(".preview-line-gutter")).toBeNull();
  });

  it("shows clamped source-line gutter labels when preview.lineNumbers is true", async () => {
    renderHarness({
      ...DEFAULT_APP_SETTINGS_V1,
      preview: { ...DEFAULT_APP_SETTINGS_V1.preview, lineNumbers: true },
    });

    const pane = await screen.findByRole("region", { name: /preview/i });
    const doc = pane.querySelector(".preview-document");
    expect(pane).toHaveClass("preview-pane--line-numbers");
    expect(doc).not.toHaveClass("preview-document--line-numbers");
    expect(doc?.querySelector(".preview-document__body")).not.toBeNull();

    await waitFor(() => {
      const nums = [...pane.querySelectorAll(".preview-line-gutter__num")].map(
        (el) => el.textContent,
      );
      expect(nums).toEqual(["1", "3", "999999"]);
    });

    const gutter = pane.querySelector(".preview-line-gutter");
    expect(gutter).toHaveAttribute("aria-hidden", "true");
    // Overlay gutter is a direct child of the scroll pane.
    expect(gutter?.parentElement).toBe(pane);
    expect(doc?.contains(gutter)).toBe(false);

    const { paddingLeft, paddingRight } = getComputedStyle(pane);
    if (paddingLeft && paddingRight && paddingLeft !== "" && paddingRight !== "") {
      expect(paddingLeft).toBe(paddingRight);
    }

    // Headings expose data-source-line on h*, not the wrapper.
    expect(
      pane.querySelector(".preview-heading")?.getAttribute("data-source-line"),
    ).toBeNull();
    expect(pane.querySelector("h1")?.getAttribute("data-source-line")).toBe("1");
  });
});
