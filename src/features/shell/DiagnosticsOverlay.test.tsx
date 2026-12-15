import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { DIAGNOSTICS_FOCUS_EVENT } from "../diagnostics/SourceDiagnosticsPanel";
import { Sidebar } from "./Sidebar";
import { SIDEBAR_SECTIONS_STORAGE_KEY } from "./sidebar-section-expanded";

const dispatchOutlineNavigate = vi.fn();
const applyAutofix = vi.fn(() => true);

vi.mock("../../application/workspace/workspace-store", () => ({
  useWorkspaceStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      initialized: true,
      initialize: vi.fn(async () => undefined),
      session: createEmptyWorkspaceSession(),
      addFolder: vi.fn(async () => undefined),
      removeRoot: vi.fn(async () => undefined),
      reorderRoots: vi.fn(async () => undefined),
    }),
}));

vi.mock("../explorer/FileTree", () => ({
  FileTree: () => <div data-testid="file-tree-stub" />,
}));

vi.mock("../outline/OutlinePanel", () => ({
  OutlinePanel: () => <div data-testid="outline-stub" />,
}));

vi.mock("../search/SearchPanel", () => ({
  SearchPanel: () => <div data-testid="search-stub" />,
}));

vi.mock("../settings/SettingsSidebar", () => ({
  SettingsSidebar: () => <div data-testid="settings-stub" />,
}));

vi.mock("../../application/shell/outline-navigation", () => ({
  dispatchOutlineNavigate: (...args: unknown[]) => dispatchOutlineNavigate(...args),
}));

vi.mock("../../application/editor/editor-autofix-bridge", () => ({
  applyDiagnosticAutofixViaActiveEditor: () => applyAutofix(),
}));

vi.mock("../../application/diagnostics/use-problems-diagnostics", () => ({
  useProblemsDiagnostics: () => ({
    diagnostics: [
      {
        id: "unclosed:code-fence:1",
        category: "unclosed",
        kind: "code-fence",
        severity: "error",
        code: "unclosed.code-fence",
        message: "Unclosed fenced code block",
        line: 4,
        range: { start: { line: 4, column: 2 }, end: { line: 4, column: 5 } },
        fix: {
          id: "fix:unclosed:code-fence:1",
          mode: "autofix",
          title: "Close fenced code block",
          description: "Insert ``` at end of file",
          edits: [
            {
              range: { start: { line: 5, column: 1 }, end: { line: 5, column: 1 } },
              newText: "```",
            },
          ],
        },
      },
    ],
    status: "ready",
    editableText: "\n\n\n ```\n",
    error: null,
    problemCount: 1,
    scanNow: vi.fn(),
    discardDiagnostic: vi.fn(),
  }),
}));

function renderSidebar(shellView: "explorer" | "search" | "settings" = "explorer") {
  return render(
    <I18nextProvider i18n={i18n}>
      <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
        <Sidebar
          shellView={shellView}
          onShowDocument={() => undefined}
          searchInputRef={createRef<HTMLInputElement | null>()}
          settingsCategory="general"
          settingsSearchQuery=""
          settingsSearchInputRef={createRef<HTMLInputElement | null>()}
          onSettingsCategoryChange={() => undefined}
          onSettingsSearchChange={() => undefined}
        />
      </AppProviders>
    </I18nextProvider>,
  );
}

describe("Diagnostics floating overlay", () => {
  beforeEach(async () => {
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    await initI18n("en");
    dispatchOutlineNavigate.mockClear();
    applyAutofix.mockClear();
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
  });

  it("expands and collapses via the Expand control", async () => {
    const user = userEvent.setup();
    renderSidebar("explorer");

    const section = screen.getByTestId("diagnostics-section");
    const toggle = screen.getByTestId("diagnostics-expand-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).not.toHaveAttribute("aria-expanded");
    expect(section).not.toHaveClass("sidebar__section--diagnostics-expanded");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(section).toHaveClass("sidebar__section--diagnostics-expanded");
    expect(screen.getByTestId("source-diagnostics-panel")).toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(section).not.toHaveClass("sidebar__section--diagnostics-expanded");
  });

  it("can read a folded section in a floating panel, close it and retain the folded preference", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const fold = screen.getByRole("button", { name: "Diagnostics" });
    const float = screen.getByTestId("diagnostics-expand-toggle");
    await user.click(fold);
    expect(screen.getByTestId("diagnostics-body")).not.toBeVisible();
    await user.click(float);
    expect(screen.getByTestId("diagnostics-body")).toBeVisible();
    expect(fold).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(screen.getByTestId("diagnostics-body")).not.toBeVisible();
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(float).toHaveFocus();
  });

  it("collapses directly from a floating view and can restore status focus", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const fold = screen.getByRole("button", { name: "Diagnostics" });
    await user.click(screen.getByTestId("diagnostics-expand-toggle"));
    await user.click(fold);
    expect(screen.getByTestId("diagnostics-section")).not.toHaveClass(
      "sidebar__section--diagnostics-expanded",
    );
    expect(screen.getByTestId("diagnostics-body")).not.toBeVisible();
    const trigger = screen.getByRole("button", { name: "Files" });
    trigger.focus();
    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });
    expect(screen.getByRole("button", { name: /Unclosed fence/ })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(fold).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the overlay on Escape only when focus is inside the panel", async () => {
    const user = userEvent.setup();
    renderSidebar("explorer");

    await user.click(screen.getByTestId("diagnostics-expand-toggle"));
    expect(screen.getByTestId("diagnostics-section")).toHaveClass(
      "sidebar__section--diagnostics-expanded",
    );

    const outside = document.createElement("input");
    outside.dataset.testid = "outside-editor";
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);

    await user.keyboard("{Escape}");
    expect(screen.getByTestId("diagnostics-section")).toHaveClass(
      "sidebar__section--diagnostics-expanded",
    );

    const row = screen.getByRole("button", { name: /Unclosed fence/ });
    row.focus();
    expect(document.activeElement).toBe(row);

    await user.keyboard("{Escape}");
    expect(screen.getByTestId("diagnostics-section")).not.toHaveClass(
      "sidebar__section--diagnostics-expanded",
    );
    expect(screen.getByTestId("diagnostics-expand-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    outside.remove();
  });

  it("opens the overlay from DIAGNOSTICS_FOCUS_EVENT (status bar)", () => {
    renderSidebar("explorer");

    expect(screen.getByTestId("diagnostics-expand-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });

    expect(screen.getByTestId("diagnostics-expand-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("diagnostics-section")).toHaveClass(
      "sidebar__section--diagnostics-expanded",
    );
  });

  it("reveals from search and focuses the first problem row", () => {
    renderSidebar("search");

    const section = screen.getByTestId("diagnostics-section");
    expect(section).toHaveAttribute("hidden");

    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });

    expect(section).not.toHaveAttribute("hidden");
    expect(section).toHaveClass("sidebar__section--diagnostics-expanded");
    const row = screen.getByRole("button", { name: /Unclosed fence/ });
    expect(document.activeElement).toBe(row);
  });

  it("reveals from settings and focuses the first problem row", () => {
    renderSidebar("settings");

    const section = screen.getByTestId("diagnostics-section");
    expect(section).toHaveAttribute("hidden");

    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });

    expect(section).not.toHaveAttribute("hidden");
    expect(section).toHaveClass("sidebar__section--diagnostics-expanded");
    const row = screen.getByRole("button", { name: /Unclosed fence/ });
    expect(document.activeElement).toBe(row);
  });

  it("dismisses before navigating, preserving the range, folds and document focus", async () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
    const trigger = screen.getByRole("button", { name: "Files" });
    trigger.focus();
    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });
    fireEvent.click(screen.getByRole("button", { name: /Unclosed fence/ }));
    expect(screen.getByTestId("diagnostics-body")).not.toBeVisible();
    expect(dispatchOutlineNavigate).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(dispatchOutlineNavigate).toHaveBeenCalledExactlyOnceWith({
        line: 4,
        column: 2,
        matchLength: 3,
      }),
    );
    expect(trigger).not.toHaveFocus();
    expect(screen.getByTestId("diagnostics-expand-toggle")).not.toHaveFocus();
  });

  it("keeps inline navigation immediate and leaves the overlay open on Apply", () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: /Unclosed fence/ }));
    expect(dispatchOutlineNavigate).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId("diagnostics-expand-toggle"));
    fireEvent.click(screen.getByTestId("problem-apply-unclosed:code-fence:1"));
    expect(applyAutofix).toHaveBeenCalledOnce();
    expect(dispatchOutlineNavigate).toHaveBeenCalledOnce();
    expect(screen.getByTestId("diagnostics-expand-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("does not use aria-modal and mounts a single SourceDiagnosticsPanel", () => {
    renderSidebar("explorer");
    fireEvent.click(screen.getByTestId("diagnostics-expand-toggle"));
    expect(screen.getByTestId("diagnostics-section")).not.toHaveAttribute("aria-modal");
    expect(screen.queryAllByTestId("source-diagnostics-panel")).toHaveLength(1);
  });
});
