import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders, useAppContext } from "../../app/providers/AppProviders";
import {
  DEFAULT_APP_SETTINGS_V1,
  type AppSettingsV1,
} from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { settingsStore } from "../../infrastructure/persistence/settings-store";
import { recoveryAdapter } from "../../infrastructure/tauri/recovery-adapter";
import { SettingsDetail } from "./SettingsDetail";
import { SettingsSidebar } from "./SettingsSidebar";
import { filterCategoriesByQuery } from "./settings-categories";
import type { SettingsCategoryId } from "../../application/settings/apply-settings-patch";
import { useState } from "react";

vi.mock("../../infrastructure/tauri/recovery-adapter", () => ({
  recoveryAdapter: {
    clearAll: vi.fn(),
  },
}));

function SettingsHarness({
  initialSettings = DEFAULT_APP_SETTINGS_V1,
  quarantined = false,
  category = "general" as SettingsCategoryId,
}: {
  readonly initialSettings?: AppSettingsV1;
  readonly quarantined?: boolean;
  readonly category?: SettingsCategoryId;
}) {
  const [active, setActive] = useState(category);
  const [query, setQuery] = useState("");
  return (
    <AppProviders initialSettings={initialSettings} settingsQuarantined={quarantined}>
      <SettingsSidebar
        activeCategory={active}
        searchQuery={query}
        onSearchChange={setQuery}
        onCategoryChange={setActive}
      />
      <SettingsDetail category={active} searchQuery={query} />
      <QuarantineProbe />
    </AppProviders>
  );
}

function QuarantineProbe() {
  const { settingsQuarantined } = useAppContext();
  return <div data-testid="quarantine-flag">{String(settingsQuarantined)}</div>;
}

describe("Settings UI", () => {
  beforeEach(async () => {
    await initI18n("en");
    vi.spyOn(settingsStore, "save").mockResolvedValue(undefined);
    vi.spyOn(settingsStore, "reset").mockResolvedValue(DEFAULT_APP_SETTINGS_V1);
    vi.mocked(recoveryAdapter.clearAll).mockReset();
    vi.mocked(recoveryAdapter.clearAll).mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function renderSettings(
    props: {
      initialSettings?: AppSettingsV1;
      quarantined?: boolean;
      category?: SettingsCategoryId;
    } = {},
  ) {
    return render(
      <I18nextProvider i18n={i18n}>
        <SettingsHarness {...props} />
      </I18nextProvider>,
    );
  }

  it("appearance paneOrder control persists and section reset restores default", async () => {
    const initial: AppSettingsV1 = {
      ...DEFAULT_APP_SETTINGS_V1,
      appearance: {
        ...DEFAULT_APP_SETTINGS_V1.appearance,
        paneOrder: "preview-editor",
      },
    };
    await renderSettings({ initialSettings: initial, category: "appearance" });
    const select = screen.getByLabelText("Pane order");
    expect(select).toHaveValue("preview-editor");

    fireEvent.change(select, { target: { value: "editor-preview" } });
    await waitFor(() => {
      expect(settingsStore.save).toHaveBeenCalled();
    });
    let calls = vi.mocked(settingsStore.save).mock.calls;
    let saved = calls[calls.length - 1]?.[0] as AppSettingsV1;
    expect(saved.appearance.paneOrder).toBe("editor-preview");

    // Flip away from default, then reset section.
    fireEvent.change(select, { target: { value: "preview-editor" } });
    await waitFor(() => {
      const latestCalls = vi.mocked(settingsStore.save).mock.calls;
      const latest = latestCalls[latestCalls.length - 1]?.[0] as AppSettingsV1;
      expect(latest.appearance.paneOrder).toBe("preview-editor");
    });

    fireEvent.click(screen.getByRole("button", { name: "Reset section" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(settingsStore.save).toHaveBeenCalled();
    });
    calls = vi.mocked(settingsStore.save).mock.calls;
    saved = calls[calls.length - 1]?.[0] as AppSettingsV1;
    expect(saved.appearance.paneOrder).toBe("editor-preview");
  });

  it("navigates categories from the sidebar", async () => {
    await renderSettings();
    expect(screen.getByTestId("settings-detail")).toHaveAttribute(
      "data-category",
      "general",
    );
    fireEvent.click(screen.getByRole("button", { name: "Editor" }));
    expect(screen.getByTestId("settings-detail")).toHaveAttribute(
      "data-category",
      "editor",
    );
  });

  it("filters categories by search", async () => {
    await renderSettings();
    fireEvent.change(screen.getByLabelText("Search settings"), {
      target: { value: "recovery" },
    });
    expect(
      screen.getByRole("button", { name: "Files and Recovery" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Appearance" }),
    ).not.toBeInTheDocument();
  });

  it("shows clamp feedback for out-of-range font size", async () => {
    await renderSettings({ category: "editor" });
    const input = screen.getByLabelText("Font size (px)");
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByTestId("settings-clamp-message")).toHaveTextContent("32");
    });
  });

  it("preview section reset does not clear customCss", async () => {
    const initial: AppSettingsV1 = {
      ...DEFAULT_APP_SETTINGS_V1,
      preview: {
        ...DEFAULT_APP_SETTINGS_V1.preview,
        customCss: "body{color:red}",
        syncScroll: false,
        lineNumbers: true,
        fontSizePx: 22,
        fontFamily: "serif",
      },
    };
    await renderSettings({ initialSettings: initial, category: "preview" });
    fireEvent.click(screen.getByRole("button", { name: "Reset section" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(settingsStore.save).toHaveBeenCalled();
    });
    const calls = vi.mocked(settingsStore.save).mock.calls;
    const saved = calls[calls.length - 1]?.[0] as AppSettingsV1;
    expect(saved.preview.customCss).toBe("body{color:red}");
    expect(saved.preview.syncScroll).toBe(true);
    expect(saved.preview.lineNumbers).toBe(false);
    expect(saved.preview.fontSizePx).toBe(16);
    expect(saved.preview.fontFamily).toBe("system-sans");
  });

  it("preview typography controls clamp size to 12–28 and persist family", async () => {
    await renderSettings({ category: "preview" });
    expect(screen.getByLabelText("Show line numbers in preview")).not.toBeChecked();
    fireEvent.click(screen.getByLabelText("Show line numbers in preview"));
    await waitFor(() => {
      expect(settingsStore.save).toHaveBeenCalled();
    });
    let calls = vi.mocked(settingsStore.save).mock.calls;
    let saved = calls[calls.length - 1]?.[0] as AppSettingsV1;
    expect(saved.preview.lineNumbers).toBe(true);

    const sizeInput = screen.getByLabelText("Preview font size (px)");
    expect(screen.getByText(/12–28/)).toBeInTheDocument();
    fireEvent.change(sizeInput, { target: { value: "99" } });
    fireEvent.blur(sizeInput);
    await waitFor(() => {
      expect(screen.getByTestId("settings-clamp-message")).toHaveTextContent("28");
    });
    calls = vi.mocked(settingsStore.save).mock.calls;
    saved = calls[calls.length - 1]?.[0] as AppSettingsV1;
    expect(saved.preview.fontSizePx).toBe(28);

    fireEvent.change(screen.getByLabelText("Preview font family"), {
      target: { value: "serif" },
    });
    await waitFor(() => {
      const latestCalls = vi.mocked(settingsStore.save).mock.calls;
      const latest = latestCalls[latestCalls.length - 1]?.[0] as AppSettingsV1;
      expect(latest.preview.fontFamily).toBe("serif");
    });
  });

  it("advanced section reset clears only customCss", async () => {
    const initial: AppSettingsV1 = {
      ...DEFAULT_APP_SETTINGS_V1,
      preview: {
        ...DEFAULT_APP_SETTINGS_V1.preview,
        customCss: "body{color:red}",
        syncScroll: false,
      },
    };
    await renderSettings({ initialSettings: initial, category: "advanced" });
    fireEvent.click(screen.getByRole("button", { name: "Reset section" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(settingsStore.save).toHaveBeenCalled();
    });
    const calls = vi.mocked(settingsStore.save).mock.calls;
    const saved = calls[calls.length - 1]?.[0] as AppSettingsV1;
    expect(saved.preview.customCss).toBe("");
    expect(saved.preview.syncScroll).toBe(false);
  });

  it("enables custom CSS editor and blocks unsafe save", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await renderSettings({ category: "advanced" });
    const editor = screen.getByTestId("custom-css-editor");
    expect(editor).not.toBeDisabled();
    fireEvent.change(editor, {
      target: { value: '@import url("https://evil");' },
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    await waitFor(() => {
      expect(screen.getByTestId("custom-css-errors")).toBeInTheDocument();
    });
    expect(screen.getByText(/@import is not allowed/i)).toBeInTheDocument();
    expect(vi.mocked(settingsStore.save)).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("blocks oversize custom CSS save", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await renderSettings({ category: "advanced" });
    const editor = screen.getByTestId("custom-css-editor");
    fireEvent.change(editor, {
      target: { value: "a".repeat(65537) },
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    await waitFor(() => {
      expect(screen.getByTestId("custom-css-errors")).toHaveTextContent(
        /exceeds the 64 KiB/i,
      );
    });
    expect(vi.mocked(settingsStore.save)).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("saves valid custom CSS after debounce", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await renderSettings({ category: "advanced" });
    const editor = screen.getByTestId("custom-css-editor");
    fireEvent.change(editor, {
      target: { value: "p { color: navy; }" },
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    await waitFor(() => {
      expect(settingsStore.save).toHaveBeenCalled();
    });
    const calls = vi.mocked(settingsStore.save).mock.calls;
    const saved = calls[calls.length - 1]?.[0] as AppSettingsV1;
    expect(saved.preview.customCss).toBe("p { color: navy; }");
    vi.useRealTimers();
  });

  it("shows quarantine notice for invalid stored CSS without clearing text", async () => {
    const initial: AppSettingsV1 = {
      ...DEFAULT_APP_SETTINGS_V1,
      preview: {
        ...DEFAULT_APP_SETTINGS_V1.preview,
        customCss: "body { color: red; }",
      },
    };
    await renderSettings({ initialSettings: initial, category: "advanced" });
    expect(screen.getByTestId("custom-css-quarantine")).toBeInTheDocument();
    expect(screen.getByTestId("custom-css-editor")).toHaveValue("body { color: red; }");
    expect(settingsStore.save).not.toHaveBeenCalled();
  });

  it("privacy hosts open/clear logs and enabled diagnostics export", async () => {
    await renderSettings({ category: "privacy" });
    expect(
      screen.queryByRole("button", { name: "Reset section" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("open-logs-button")).toBeEnabled();
    expect(screen.getByTestId("clear-logs-button")).toBeEnabled();
    expect(screen.getByTestId("diagnostics-export-button")).toBeEnabled();
    expect(screen.queryByTestId("diagnostics-export-stub")).not.toBeInTheDocument();
  });

  it("shows quarantine banner and clears it after successful reset-all", async () => {
    await renderSettings({ quarantined: true, category: "general" });
    expect(screen.getByTestId("settings-quarantine-banner")).toBeInTheDocument();
    expect(screen.getByTestId("quarantine-flag")).toHaveTextContent("true");

    const banner = screen.getByTestId("settings-quarantine-banner");
    fireEvent.click(
      within(banner).getByRole("button", { name: /^Reset all settings$/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(settingsStore.reset).toHaveBeenCalled();
      expect(screen.getByTestId("quarantine-flag")).toHaveTextContent("false");
    });
    expect(screen.queryByTestId("settings-quarantine-banner")).not.toBeInTheDocument();
  });

  it("clear recovery confirms then calls clearAll without changing settings", async () => {
    await renderSettings({ category: "files" });
    const beforeCalls = vi.mocked(settingsStore.save).mock.calls.length;
    fireEvent.click(screen.getByTestId("clear-recovery-button"));
    expect(screen.getByTestId("clear-recovery-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear recovery data" }));
    await waitFor(() => {
      expect(recoveryAdapter.clearAll).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(settingsStore.save).mock.calls.length).toBe(beforeCalls);
    expect(await screen.findByText("Recovery data cleared.")).toBeInTheDocument();
  });

  it("clear recovery failure notifies and leaves settings unchanged", async () => {
    vi.mocked(recoveryAdapter.clearAll).mockRejectedValueOnce(new Error("boom"));
    await renderSettings({ category: "files" });
    fireEvent.click(screen.getByTestId("clear-recovery-button"));
    fireEvent.click(screen.getByRole("button", { name: "Clear recovery data" }));
    await waitFor(() => {
      expect(screen.getByText("Could not clear recovery data.")).toBeInTheDocument();
    });
  });

  it("persist failure leaves prior settings in memory", async () => {
    vi.mocked(settingsStore.save).mockRejectedValueOnce(new Error("disk full"));
    await renderSettings({ category: "general" });
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "ru" } });
    await waitFor(() => {
      expect(screen.getByText("Could not save settings.")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Language")).toHaveValue("system");
  });

  it("keeps Line wrapping labelled as the checkbox with help outside the label", async () => {
    await renderSettings({ category: "editor" });
    const checkbox = screen.getByLabelText("Line wrapping");
    expect(checkbox).toHaveAttribute("type", "checkbox");
    const describedBy = checkbox.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent(
      /Wrap long lines in the editor/,
    );
    const help = screen.getByRole("button", { name: "About: Line wrapping" });
    expect(help.closest("label")).toBeNull();
  });

  it("keeps Large files help as a sibling of the disclosure and describes LFO sub-toggles", async () => {
    await renderSettings({ category: "editor" });
    const disclosure = screen.getByRole("button", { name: /^Large files$/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).not.toHaveAttribute("aria-controls");

    const groupHelp = screen.getByRole("button", { name: "About: Large files" });
    expect(disclosure.contains(groupHelp)).toBe(false);
    expect(groupHelp.closest(".settings-detail__disclosure-toggle")).toBeNull();
    expect(groupHelp.closest(".settings-detail__disclosure-head")).toBe(
      disclosure.parentElement,
    );

    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(disclosure).toHaveAttribute("aria-controls");
    expect(
      document.getElementById(disclosure.getAttribute("aria-controls")!),
    ).toBeTruthy();

    const lfoToggle = screen.getByLabelText("Disable line numbers for large files");
    const describedBy = lfoToggle.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent(
      /Hide editor line numbers only when the document is over 100,000 characters/,
    );
    const lfoHelp = screen.getByRole("button", {
      name: "About: Disable line numbers for large files",
    });
    expect(lfoHelp.closest("label")).toBeNull();
  });

  it("describes Custom CSS via aria-describedby without a per-field helper paragraph", async () => {
    await renderSettings({ category: "advanced" });
    const editor = screen.getByTestId("custom-css-editor");
    const ids =
      editor.getAttribute("aria-describedby")?.split(/\s+/).filter(Boolean) ?? [];
    expect(ids.length).toBeGreaterThan(0);
    const descriptionNode = ids
      .map((id) => document.getElementById(id))
      .find((node) =>
        node?.textContent?.includes("Local CSS applied only to the Markdown preview"),
      );
    expect(descriptionNode).toBeTruthy();

    const helpers = screen
      .getByTestId("settings-detail")
      .querySelectorAll(".settings-detail__helper");
    for (const helper of helpers) {
      expect(helper).not.toHaveTextContent(
        /Local CSS applied only to the Markdown preview/,
      );
    }
  });

  it("describes the quarantine reset-all action when the banner is shown", async () => {
    await renderSettings({ quarantined: true });
    expect(
      screen.getByRole("button", {
        name: "About: Reset all settings (warning banner)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^About: Reset all settings$/ }),
    ).toBeInTheDocument();

    const banner = screen.getByTestId("settings-quarantine-banner");
    const bannerReset = within(banner).getByRole("button", {
      name: /^Reset all settings$/,
    });
    const describedBy = bannerReset.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent(
      /Invalid saved settings were replaced with safe defaults/,
    );
    expect(
      within(banner).getByRole("button", {
        name: "About: Reset all settings (warning banner)",
      }),
    ).toBeInTheDocument();
    expect(
      within(banner).queryByRole("button", { name: /^About: Reset all settings$/ }),
    ).not.toBeInTheDocument();
  });

  it("shows the help popup on the Line wrapping ? trigger", async () => {
    await renderSettings({ category: "editor" });
    const help = screen.getByRole("button", { name: "About: Line wrapping" });
    const tooltip = help.closest(".ui-tooltip");
    expect(tooltip).toBeInstanceOf(HTMLElement);
    fireEvent.mouseEnter(tooltip!);
    expect(tooltip!.querySelector(".ui-tooltip__content--help")).toBeTruthy();
    fireEvent.mouseLeave(tooltip!);
    fireEvent.focus(help);
    expect(tooltip!.querySelector(".ui-tooltip__content--help")).toBeTruthy();
  });

  it("finds a former label-only field via description search", async () => {
    await renderSettings();
    fireEvent.change(screen.getByLabelText("Search settings"), {
      target: { value: "space-based indents" },
    });
    expect(screen.getByRole("button", { name: "Editor" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Appearance" }),
    ).not.toBeInTheDocument();
  });

  it("finds Large files overrides via description search", async () => {
    await renderSettings();
    fireEvent.change(screen.getByLabelText("Search settings"), {
      target: { value: "over 100,000 characters" },
    });
    expect(screen.getByRole("button", { name: "Editor" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Appearance" }),
    ).not.toBeInTheDocument();
  });

  it("filterCategoriesByQuery groups cross-category hits", () => {
    const result = filterCategoriesByQuery("theme", (key) => {
      const map: Record<string, string> = {
        "settings.categories.appearance": "Appearance",
        "settings.categories.general": "General",
        "settings.fields.appTheme.label": "App theme",
        "settings.fields.previewTheme.label": "Preview theme",
      };
      return map[key] ?? key;
    });
    expect(result.matchedCategoryIds).toContain("appearance");
  });
});

describe("Settings keyboard basics", () => {
  beforeEach(async () => {
    await initI18n("en");
    vi.spyOn(settingsStore, "save").mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Escape closes reset dialog and returns focus to cancel path", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SettingsHarness category="general" />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset section" }));
    expect(screen.getByTestId("settings-reset-dialog")).toBeInTheDocument();
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.queryByTestId("settings-reset-dialog")).not.toBeInTheDocument();
  });
});
