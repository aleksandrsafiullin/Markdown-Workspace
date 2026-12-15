import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createRef } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "../../app/providers/AppProviders";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { documentService } from "../../application/documents/document-store";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { Sidebar } from "./Sidebar";
import { SIDEBAR_SECTIONS_STORAGE_KEY } from "./sidebar-section-expanded";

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

vi.mock("../diagnostics/SourceDiagnosticsPanel", () => ({
  DIAGNOSTICS_FOCUS_EVENT: "diagnostics-focus",
  SourceDiagnosticsPanel: () => <div data-testid="diagnostics-stub" />,
}));

vi.mock("../search/SearchPanel", () => ({
  SearchPanel: () => <div data-testid="search-stub" />,
}));

vi.mock("../settings/SettingsSidebar", () => ({
  SettingsSidebar: () => <div data-testid="settings-stub" />,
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

describe("Sidebar file actions", () => {
  beforeEach(async () => {
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    await initI18n("en");
    resetCommandRegistryForTests();
    const registry = getCommandRegistry();
    for (const id of [
      COMMAND_IDS.FILE_NEW,
      COMMAND_IDS.FILE_OPEN,
      COMMAND_IDS.FILE_SAVE,
    ]) {
      registry.register({
        id,
        label: id,
        category: "file",
        shortcuts: [],
        enabled: true,
        handler: vi.fn(),
      });
    }
    documentService.createUntitled();
    documentService.setPaneVisibility(documentService.getActiveDocument()!.id, {
      editorVisible: true,
      previewVisible: true,
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    resetCommandRegistryForTests();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  it("routes New/Open/Save clicks through registry.execute", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");

    renderSidebar("explorer");

    const fileActions = screen.getByRole("group", { name: "File actions" });
    expect(fileActions).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^New$/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FILE_NEW);

    fireEvent.click(screen.getByRole("button", { name: /^Open$/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FILE_OPEN);

    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FILE_SAVE);
  });

  it("shows file actions in search view and omits them in settings", () => {
    const { unmount } = renderSidebar("search");
    expect(screen.getByRole("group", { name: "File actions" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /pane visibility/i })).toBeInTheDocument();
    unmount();

    renderSidebar("settings");
    expect(
      screen.queryByRole("group", { name: "File actions" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: /pane visibility/i }),
    ).not.toBeInTheDocument();
  });

  it("disables Save when registry.setDisabled(FILE_SAVE) and re-enables", () => {
    const registry = getCommandRegistry();
    renderSidebar("explorer");

    const save = screen.getByRole("button", { name: /^Save$/i });
    expect(save).not.toBeDisabled();

    act(() => {
      registry.setDisabled(COMMAND_IDS.FILE_SAVE, "No active document");
    });
    expect(screen.getByRole("button", { name: /^Save$/i })).toBeDisabled();

    act(() => {
      registry.setEnabled(COMMAND_IDS.FILE_SAVE, true);
    });
    expect(screen.getByRole("button", { name: /^Save$/i })).not.toBeDisabled();
  });

  it("pins pane toggles to the right of New/Open/Save", () => {
    renderSidebar("explorer");

    const fileActions = screen.getByRole("group", { name: "File actions" });
    const panes = within(fileActions).getByRole("group", {
      name: /pane visibility/i,
    });
    const primary = fileActions.querySelector(".sidebar__file-actions-primary");
    expect(primary).not.toBeNull();
    expect(
      within(primary as HTMLElement).getByRole("button", { name: /^New$/i }),
    ).toBeInTheDocument();
    expect(
      within(primary as HTMLElement).getByRole("button", { name: /^Save$/i }),
    ).toBeInTheDocument();
    expect(fileActions.lastElementChild).toBe(panes);
    expect(
      primary!.compareDocumentPosition(panes) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("toggles panes and locks the last visible pane", () => {
    renderSidebar("explorer");

    const editor = screen.getByRole("button", { name: /source pane/i });
    const preview = screen.getByRole("button", { name: /preview pane/i });
    expect(editor).toHaveAttribute("aria-pressed", "true");
    expect(preview).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(editor);
    expect(documentService.getActiveDocument()?.editorVisible).toBe(false);
    expect(documentService.getActiveDocument()?.previewVisible).toBe(true);

    const lockedPreview = screen.getByRole("button", {
      name: /at least one pane must stay visible/i,
    });
    expect(lockedPreview).toBeDisabled();
    expect(lockedPreview).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(lockedPreview);
    expect(documentService.getActiveDocument()?.previewVisible).toBe(true);
  });

  it("shows tooltips for pane visibility buttons", () => {
    renderSidebar("explorer");

    const editor = screen.getByRole("button", { name: /source pane/i });
    const wrapper = editor.closest(".ui-tooltip");
    expect(wrapper).not.toBeNull();
    fireEvent.mouseEnter(wrapper!);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/source pane/i);
  });
});

describe("Sidebar section disclosure", () => {
  beforeEach(async () => {
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    await initI18n("en");
    resetCommandRegistryForTests();
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    resetCommandRegistryForTests();
  });

  it("defaults Files/Structure/Recent expanded with disclosure a11y", () => {
    renderSidebar("explorer");

    const files = screen.getByRole("button", { name: /^Files$/i });
    const outline = screen.getByRole("button", { name: /^Outline$/i });
    const recent = screen.getByRole("button", { name: /^Recent files$/i });

    expect(files).toHaveAttribute("aria-expanded", "true");
    expect(outline).toHaveAttribute("aria-expanded", "true");
    expect(recent).toHaveAttribute("aria-expanded", "true");
    expect(files).toHaveAttribute("aria-controls", "sidebar-section-files");
    expect(outline).toHaveAttribute("aria-controls", "sidebar-section-outline");
    expect(recent).toHaveAttribute("aria-controls", "sidebar-section-recent");

    expect(screen.getByTestId("file-tree-stub")).toBeVisible();
    expect(screen.getByTestId("outline-stub")).toBeVisible();
    expect(screen.getByTestId("diagnostics-stub")).toBeVisible();
  });

  it("collapses Files while keeping FileTree mounted (hidden)", () => {
    renderSidebar("explorer");

    const files = screen.getByRole("button", { name: /^Files$/i });
    fireEvent.click(files);

    expect(files).toHaveAttribute("aria-expanded", "false");
    const tree = screen.getByTestId("file-tree-stub");
    expect(tree).toBeInTheDocument();
    expect(tree.closest(".sidebar__section-body")).toHaveAttribute("hidden");
    expect(tree).not.toBeVisible();
  });

  it("collapses Structure while keeping OutlinePanel mounted (hidden)", () => {
    renderSidebar("explorer");

    const outline = screen.getByRole("button", { name: /^Outline$/i });
    fireEvent.click(outline);

    expect(outline).toHaveAttribute("aria-expanded", "false");
    const panel = screen.getByTestId("outline-stub");
    expect(panel).toBeInTheDocument();
    expect(panel.closest(".sidebar__section-body")).toHaveAttribute("hidden");
    expect(panel).not.toBeVisible();
  });

  it("collapses Recent files and hides empty state", () => {
    renderSidebar("explorer");

    const recent = screen.getByRole("button", { name: /^Recent files$/i });
    fireEvent.click(recent);

    expect(recent).toHaveAttribute("aria-expanded", "false");
    const body = document.getElementById("sidebar-section-recent");
    expect(body).toHaveAttribute("hidden");
    expect(body).not.toBeVisible();
  });

  it("persists independent root and diagnostics disclosure while keeping actions available", () => {
    const { unmount } = renderSidebar();
    const roots = screen.getByRole("button", { name: "Workspace roots" });
    const diagnostics = screen.getByRole("button", { name: "Diagnostics" });
    for (const button of [roots, diagnostics]) {
      expect(button).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-expanded", "false");
      const body = document.getElementById(button.getAttribute("aria-controls")!);
      expect(body).not.toBeVisible();
    }
    expect(screen.getByRole("button", { name: "Add folder" })).toBeVisible();
    expect(screen.getByTestId("diagnostics-expand-toggle")).toBeVisible();
    expect(screen.getByTestId("diagnostics-stub")).not.toBeVisible();
    expect(screen.getByTestId("file-tree-stub")).toBeVisible();
    unmount();

    renderSidebar();
    expect(screen.getByText("No folders added yet.")).not.toBeVisible();
    expect(screen.getByTestId("diagnostics-stub")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
    expect(screen.getByTestId("diagnostics-stub")).toBeVisible();
    expect(screen.getByText("No folders added yet.")).not.toBeVisible();
  });

  it("persists collapse state across remount", () => {
    const { unmount } = renderSidebar("explorer");
    fireEvent.click(screen.getByRole("button", { name: /^Files$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Recent files$/i }));
    unmount();

    renderSidebar("explorer");
    expect(screen.getByRole("button", { name: /^Files$/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByRole("button", { name: /^Outline$/i })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Recent files$/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByTestId("file-tree-stub")).not.toBeVisible();
  });

  it("does not expose section toggles in search view", () => {
    renderSidebar("search");
    expect(screen.queryByRole("button", { name: /^Files$/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Outline$/i }),
    ).not.toBeInTheDocument();
  });
});

describe("Sidebar diagnostics expand control", () => {
  beforeEach(async () => {
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
  });

  it("toggles the floating diagnostics overlay class", () => {
    renderSidebar("explorer");

    const toggle = screen.getByTestId("diagnostics-expand-toggle");
    const section = screen.getByTestId("diagnostics-section");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).not.toHaveAttribute("aria-expanded");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(section).toHaveClass("sidebar__section--diagnostics-expanded");
    expect(screen.getByTestId("diagnostics-stub")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(section).not.toHaveClass("sidebar__section--diagnostics-expanded");
  });

  it("opens overlay on diagnostics-focus and closes Escape only when focus is inside", () => {
    renderSidebar("explorer");

    act(() => {
      window.dispatchEvent(new Event("diagnostics-focus"));
    });
    const toggle = screen.getByTestId("diagnostics-expand-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    const outside = document.createElement("input");
    document.body.appendChild(outside);
    outside.focus();
    fireEvent.keyDown(outside, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    toggle.focus();
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    outside.remove();
  });
});
