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
import { requestAboutFocus } from "../../application/about/about-focus";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import { documentService } from "../../application/documents/document-store";
import { DocumentService } from "../../application/documents/document-service";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import { PRINT_VIEW_FOCUS_EVENT } from "../../application/print/print-view-focus";
import { OUTLINE_NAVIGATE_EVENT } from "../../application/shell/outline-navigation";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { registerDefaultCommands } from "../../application/commands/register-default-commands";
import {
  requestRevealInTree,
  resetPendingRevealForTests,
} from "../../application/shell/reveal-in-tree";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { settingsStore } from "../../infrastructure/persistence/settings-store";
import * as tauri from "../../infrastructure/tauri/is-tauri";
import { requestSettingsFocus } from "./shell-view";
import { AppShell } from "./AppShell";
import { SIDEBAR_LAYOUT_STORAGE_KEY } from "./sidebar-layout";
import { SIDEBAR_SECTIONS_STORAGE_KEY } from "./sidebar-section-expanded";
import { DIAGNOSTICS_FOCUS_EVENT } from "../diagnostics/SourceDiagnosticsPanel";

async function renderShell(
  settings: typeof DEFAULT_APP_SETTINGS_V1 = DEFAULT_APP_SETTINGS_V1,
  locale: "en" | "ru" = "en",
) {
  await initI18n(locale);
  return render(
    <I18nextProvider i18n={i18n}>
      <AppProviders initialSettings={settings}>
        <AppShell />
      </AppProviders>
    </I18nextProvider>,
  );
}

describe("AppShell", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    registerDefaultCommands({
      onUnavailable: () => undefined,
      onThemeChange: async () => undefined,
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem(SIDEBAR_LAYOUT_STORAGE_KEY);
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    resetCommandRegistryForTests();
    resetPendingRevealForTests();
    vi.restoreAllMocks();
  });

  it("renders shell regions", async () => {
    await renderShell();
    expect(screen.getByRole("navigation", { name: "Activity" })).toBeInTheDocument();
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByRole("toolbar")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });

  it("remembers visibility and width, with a visible rail control to reopen", async () => {
    const { unmount } = await renderShell();
    const toggle = screen.getByRole("button", { name: "Hide sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", "sidebar-panel");
    expect(toggle.getAttribute("aria-keyshortcuts")).toMatch(
      /^(Meta|Control)\+Alt\+B$/,
    );
    const divider = screen.getByRole("separator", { name: "Resize sidebar" });
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName("Show sidebar");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(divider).not.toBeVisible();
    expect(screen.getByRole("main")).toBeVisible();
    expect(screen.getByTestId("source-diagnostics-panel")).not.toBeVisible();
    unmount();

    await renderShell();
    const reopen = screen.getByRole("button", { name: "Show sidebar" });
    fireEvent.click(reopen);
    expect(screen.getByRole("separator", { name: "Resize sidebar" })).toHaveAttribute(
      "aria-valuenow",
      "264",
    );
    fireEvent.click(reopen);
    fireEvent.click(screen.getByRole("button", { name: "Explorer" }));
    expect(screen.getByRole("heading", { name: "Explorer" })).toBeVisible();
  });

  it("returns focus to the rail when a command hides the focused panel", async () => {
    await renderShell();
    screen.getByRole("button", { name: "Files" }).focus();
    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR);
    });
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search query" })).toHaveFocus(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-sidebar")).toBeVisible();
  });

  it("reveals Diagnostics on demand and hides a floating panel with the sidebar", async () => {
    await renderShell();
    const toggle = screen.getByRole("button", { name: "Hide sidebar" });
    fireEvent.click(toggle);
    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });
    const panel = screen.getByTestId("diagnostics-section");
    expect(panel).toBeVisible();
    expect(panel).toHaveClass("sidebar__section--diagnostics-expanded");
    fireEvent.click(toggle);
    expect(panel).not.toBeVisible();
    fireEvent.click(toggle);
    expect(panel).not.toHaveClass("sidebar__section--diagnostics-expanded");
  });

  it("reveals a hidden and folded file tree via the explorer command", async () => {
    await renderShell();
    const files = screen.getByRole("button", { name: "Files" });
    fireEvent.click(files);
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    act(() => requestRevealInTree("/workspace/docs/guide.md"));
    expect(files).toBeVisible();
    expect(files).toHaveAttribute("aria-expanded", "true");
  });

  it("restores the document before navigating from Settings diagnostics without unfolding sections", async () => {
    documentService.createUntitled();
    const active = documentService.getActiveDocument()!;
    documentService.applyChange(active.id, "# Example\n\n```\nopen");
    const { unmount } = await renderShell();
    const navigate = vi.fn();
    window.addEventListener(OUTLINE_NAVIGATE_EVENT, navigate);
    try {
      fireEvent.click(screen.getByRole("button", { name: "Files" }));
      fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
      const folds = localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      expect(screen.getByTestId("settings-detail")).toBeVisible();
      act(() => {
        window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
      });
      const row = await screen.findByRole(
        "button",
        { name: /Unclosed fence/ },
        { timeout: 2500 },
      );
      fireEvent.click(row);
      expect(screen.queryByTestId("settings-detail")).toBeNull();
      expect(screen.getByRole("tablist")).toBeVisible();
      expect(screen.getByTestId("diagnostics-body")).not.toBeVisible();
      expect(localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY)).toBe(folds);
      expect(navigate).not.toHaveBeenCalled();
      await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
      expect(navigate.mock.calls[0][0].detail.line).toBe(3);
    } finally {
      window.removeEventListener(OUTLINE_NAVIGATE_EVENT, navigate);
      unmount();
      documentService.closeDocument(active.id);
    }
  });

  it.each(["{bad json", '{"collapsed":"yes","width":999999}'])(
    "falls back to a usable layout for invalid sidebar preferences %s",
    async (value) => {
      localStorage.setItem(SIDEBAR_LAYOUT_STORAGE_KEY, value);
      await renderShell();
      expect(screen.getByRole("separator", { name: "Resize sidebar" })).toHaveAttribute(
        "aria-valuenow",
        "256",
      );
    },
  );

  it.each([
    { key: "b", ctrlKey: true },
    { key: "и", metaKey: true, code: "KeyB" },
  ])("handles Mod+Alt+B only once in the browser for %j", async (options) => {
    await renderShell();
    const chord = { ...options, altKey: true, cancelable: true };
    const execute = vi.spyOn(getCommandRegistry(), "execute");
    const consumed = new KeyboardEvent("keydown", chord);
    consumed.preventDefault();
    fireEvent(window, consumed);
    fireEvent.keyDown(window, { ...chord, isComposing: true });
    fireEvent.keyDown(window, { ...chord, modifierAltGraph: true });
    fireEvent.keyDown(window, { ...chord, repeat: true });
    expect(execute).not.toHaveBeenCalledWith(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR);
    const toggle = new KeyboardEvent("keydown", chord);
    fireEvent(window, toggle);
    expect(toggle.defaultPrevented).toBe(true);
    expect(execute).toHaveBeenCalledWith(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR);
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeVisible();
  });

  it("dispatches menu commands received by the Windows WebView exactly once", async () => {
    await renderShell();
    const registry = getCommandRegistry();
    const execute = vi.spyOn(registry, "execute").mockResolvedValue(true);
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const native = vi.spyOn(tauri, "isTauri").mockReturnValue(true);
    const field = document.createElement("div");
    field.setAttribute("contenteditable", "true");
    document.body.appendChild(field);
    const save = { ctrlKey: true, key: "ы", code: "KeyS" };
    try {
      registry.setEnabled(COMMAND_IDS.FILE_NEW, true);
      registry.setEnabled(COMMAND_IDS.FILE_SAVE, false);
      fireEvent.keyDown(field, save);
      registry.setEnabled(COMMAND_IDS.FILE_SAVE, true);
      registry.setEnabled(COMMAND_IDS.FILE_CLOSE, true);
      expect(fireEvent.keyDown(field, { key: "z", code: "KeyW", ctrlKey: true })).toBe(
        true,
      );
      fireEvent.keyDown(field, { ...save, key: "Process" });
      fireEvent.keyDown(field, { ...save, key: "Dead" });
      fireEvent.keyDown(field, { ...save, keyCode: 229 });
      fireEvent.keyDown(field, { ...save, repeat: true });
      fireEvent.keyDown(field, { ...save, isComposing: true });
      fireEvent.keyDown(field, { ...save, modifierAltGraph: true });
      const consumed = new KeyboardEvent("keydown", {
        ...save,
        cancelable: true,
        bubbles: true,
      });
      consumed.preventDefault();
      fireEvent(field, consumed);
      field.setAttribute("aria-modal", "true");
      fireEvent.keyDown(field, save);
      field.removeAttribute("aria-modal");
      platform.mockReturnValue("MacIntel");
      fireEvent.keyDown(field, save);
      platform.mockReturnValue("Win32");
      native.mockReturnValue(false);
      fireEvent.keyDown(field, save);
      native.mockReturnValue(true);
      expect(execute).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(field, save)).toBe(false);
      fireEvent.keyDown(window, { key: "n", ctrlKey: true });
      fireEvent.keyDown(window, { key: "b", ctrlKey: true, altKey: true });
      expect(execute.mock.calls).toEqual([
        [COMMAND_IDS.FILE_SAVE],
        [COMMAND_IDS.FILE_NEW],
        [COMMAND_IDS.VIEW_TOGGLE_SIDEBAR],
      ]);
    } finally {
      field.remove();
    }
  });

  it("does not edit the hidden document from Windows Settings", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const registry = getCommandRegistry();
    const execute = vi.spyOn(registry, "execute").mockResolvedValue(true);
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    vi.spyOn(tauri, "isTauri").mockReturnValue(true);
    registry.setEnabled(COMMAND_IDS.FILE_SAVE, true);
    registry.setEnabled(COMMAND_IDS.FILE_NEW, true);
    registry.setEnabled(COMMAND_IDS.FILE_CLOSE, true);
    for (const key of ["s", "n", "w"]) {
      fireEvent.keyDown(window, { key, ctrlKey: true });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends Windows Save through atomic persistence and New to a single tab", async () => {
    const io = new FakeDocumentIoPort();
    const path = "C:/workspace/notes.md";
    io.seed(path, {
      canonicalPath: path,
      displayPath: "notes.md",
      text: "word",
      encoding: "utf-8",
      lineEnding: "crlf",
      hadFinalNewline: true,
      fingerprint: { byteLength: 6, modifiedAtMs: 1, contentHash: "before" },
      softSizeWarning: false,
      isReadOnly: false,
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (file) => file,
    });
    const document = await service.openPath(path);
    service.applyChange(document!.id, "**word**");
    resetCommandRegistryForTests();
    registerDefaultCommands({ documentService: service, onUnavailable: vi.fn() });
    await renderShell();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    vi.spyOn(tauri, "isTauri").mockReturnValue(true);
    const write = vi.spyOn(io, "saveAtomic");
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(service.getActiveDocument()?.isDirty).toBe(false));
    expect(write).toHaveBeenCalledTimes(1);
    expect(await io.read(path)).toMatchObject({ text: "**word**", lineEnding: "crlf" });
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(service.getCollection().documents).toHaveLength(2);
    expect(service.getActiveDocument()?.id).not.toBe(document!.id);
  });

  it("lets the native menu handle the sidebar chord without toggling twice", async () => {
    await renderShell();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const registry = getCommandRegistry();
    const execute = vi.spyOn(registry, "execute");
    vi.spyOn(tauri, "isTauri").mockReturnValue(true);
    fireEvent.keyDown(window, { key: "b", ctrlKey: true, altKey: true });
    expect(execute).not.toHaveBeenCalledWith(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR);
    await act(async () => {
      await registry.execute(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR);
    });
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeVisible();
  });

  it("anchors About me in a separate bottom rail group and opens the author view", async () => {
    await renderShell();
    const rail = screen.getByRole("navigation", { name: "Activity" });
    const primary = within(rail).getByTestId("activity-rail-primary");
    const footer = within(rail).getByTestId("activity-rail-footer");
    expect(primary).toContainElement(screen.getByRole("button", { name: "Explorer" }));
    expect(primary).toContainElement(screen.getByRole("button", { name: "Settings" }));
    expect(footer).toContainElement(screen.getByRole("button", { name: "About me" }));
    expect(footer).toHaveClass("activity-rail__footer");
    expect(footer).not.toContainElement(
      screen.getByRole("button", { name: "Explorer" }),
    );

    const aboutButton = screen.getByRole("button", { name: "About me" });
    aboutButton.focus();
    fireEvent.click(aboutButton);
    expect(screen.getByRole("dialog", { name: "About me" })).toBeInTheDocument();
    expect(screen.getByTestId("about-author-content")).toBeInTheDocument();
    expect(screen.getByText("Aleksandr Safiullin")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Application" }),
    ).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("about-dialog")).not.toBeInTheDocument();
    expect(aboutButton).toHaveFocus();
  });

  it("localizes the rail About me action in Russian", async () => {
    await renderShell(
      {
        ...DEFAULT_APP_SETTINGS_V1,
        locale: "ru",
        onboardingDismissed: true,
      },
      "ru",
    );
    expect(screen.getByRole("button", { name: "Обо мне" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Обо мне" }));
    expect(screen.getByRole("dialog", { name: "Обо мне" })).toBeInTheDocument();
    expect(screen.getByText("Aleksandr Safiullin")).toBeInTheDocument();
  });

  it("keeps the native About event on the application metadata view", async () => {
    await renderShell();
    act(() => {
      requestAboutFocus();
    });
    expect(screen.getByRole("dialog", { name: "About" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Application" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Check for updates/i }),
    ).toBeInTheDocument();
  });

  it("shows file actions in sidebar and not on toolbar", async () => {
    await renderShell();
    const toolbar = screen.getByRole("toolbar", { name: "Toolbar" });
    expect(
      within(toolbar).queryByRole("button", { name: /^New$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: /^Open$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: /^Save$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("group", { name: /pane visibility/i }),
    ).not.toBeInTheDocument();

    const fileActions = screen.getByRole("group", { name: "File actions" });
    expect(
      within(fileActions).getByRole("button", { name: /^New$/i }),
    ).toBeInTheDocument();
    expect(
      within(fileActions).getByRole("button", { name: /^Open$/i }),
    ).toBeInTheDocument();
    expect(
      within(fileActions).getByRole("button", { name: /^Save$/i }),
    ).toBeInTheDocument();
    expect(
      within(fileActions).getByRole("group", { name: /pane visibility/i }),
    ).toBeInTheDocument();
  });

  it("opens command palette on Mod+Shift+P and quick open on Mod+P", async () => {
    await renderShell();

    await act(async () => {
      fireEvent.keyDown(window, { key: "p", metaKey: true, shiftKey: true });
    });
    expect(screen.getByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();

    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape" });
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: "p", metaKey: true, shiftKey: false });
    });
    expect(screen.getByRole("dialog", { name: "Quick Open" })).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Command Palette" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    { key: "f", metaKey: true },
    { key: "f", ctrlKey: true },
    { key: "а", code: "KeyF", metaKey: true },
  ])("dispatches current-document Find globally for %j", async (chord) => {
    await renderShell();
    const registry = getCommandRegistry();
    registry.setEnabled(COMMAND_IDS.EDIT_FIND, true);
    const execute = vi.spyOn(registry, "execute");
    const event = new KeyboardEvent("keydown", { ...chord, cancelable: true });
    fireEvent(window, event);
    expect(event.defaultPrevented).toBe(true);
    expect(execute).toHaveBeenCalledWith(COMMAND_IDS.EDIT_FIND);
  });

  it("keeps workspace search separate and respects modal keyboard focus", async () => {
    await renderShell();
    const registry = getCommandRegistry();
    registry.setEnabled(COMMAND_IDS.EDIT_FIND, true);
    const execute = vi.spyOn(registry, "execute");
    fireEvent.keyDown(window, { key: "f", ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search query" })).toHaveFocus(),
    );
    expect(execute).not.toHaveBeenCalledWith(COMMAND_IDS.EDIT_FIND);
    fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
    expect(screen.getByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(execute).not.toHaveBeenCalledWith(COMMAND_IDS.EDIT_FIND);
  });

  it("dispatches format.bold chord via registry.execute when enabled (C1)", async () => {
    await renderShell();
    const registry = getCommandRegistry();
    registry.setEnabled(COMMAND_IDS.FORMAT_BOLD, true);
    const executeSpy = vi.spyOn(registry, "execute");

    await act(async () => {
      fireEvent.keyDown(window, {
        key: "b",
        code: "KeyB",
        metaKey: true,
        shiftKey: true,
      });
    });

    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_BOLD);
  });

  it("never formats a hidden document, a form field or a repeated key", async () => {
    await renderShell();
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");
    const chord = { key: "b", code: "KeyB", metaKey: true };
    registry.setEnabled(COMMAND_IDS.FORMAT_BOLD, true);
    fireEvent.keyDown(window, { ...chord, repeat: true });
    const select = document.createElement("select");
    document.body.append(select);
    try {
      fireEvent.keyDown(select, chord);
      select.setAttribute("aria-modal", "true");
      fireEvent.keyDown(window, chord);
    } finally {
      select.remove();
    }
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    registry.setEnabled(COMMAND_IDS.FORMAT_BOLD, true);
    fireEvent.keyDown(window, chord);
    expect(executeSpy).not.toHaveBeenCalledWith(COMMAND_IDS.FORMAT_BOLD);
  });

  it("does not dispatch format chords when disabled (Read / locked)", async () => {
    await renderShell();
    const registry = getCommandRegistry();
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(false);
    const executeSpy = vi.spyOn(registry, "execute");

    await act(async () => {
      fireEvent.keyDown(window, {
        key: "b",
        code: "KeyB",
        metaKey: true,
        shiftKey: true,
      });
    });

    expect(executeSpy).not.toHaveBeenCalledWith(COMMAND_IDS.FORMAT_BOLD);
  });

  it("routes Mod+Alt+P to print without opening quick open", async () => {
    await renderShell();
    const printRequests: string[] = [];
    const listener = () => printRequests.push("print");
    window.addEventListener(PRINT_VIEW_FOCUS_EVENT, listener);

    try {
      await act(async () => {
        fireEvent.keyDown(window, {
          key: "p",
          code: "KeyP",
          metaKey: true,
          altKey: true,
        });
      });
      expect(printRequests).toEqual(["print"]);
      expect(
        screen.queryByRole("dialog", { name: "Quick Open" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("dialog", { name: "Command Palette" }),
      ).not.toBeInTheDocument();

      // macOS Alt+P emits a different key value; the code fallback must still match.
      await act(async () => {
        fireEvent.keyDown(window, {
          key: "π",
          code: "KeyP",
          metaKey: true,
          altKey: true,
        });
      });
      expect(printRequests).toEqual(["print", "print"]);
      expect(
        screen.queryByRole("dialog", { name: "Quick Open" }),
      ).not.toBeInTheDocument();

      // Plain Mod+P still opens Quick Open and does not request print.
      await act(async () => {
        fireEvent.keyDown(window, { key: "p", code: "KeyP", metaKey: true });
      });
      expect(screen.getByRole("dialog", { name: "Quick Open" })).toBeInTheDocument();
      expect(printRequests).toHaveLength(2);
    } finally {
      window.removeEventListener(PRINT_VIEW_FOCUS_EVENT, listener);
    }
  });

  it("opens the print overlay for the active document via file.print", async () => {
    documentService.createUntitled();
    const registry = getCommandRegistry();
    registry.setEnabled(COMMAND_IDS.FILE_PRINT, true);
    await renderShell();
    await act(async () => {
      await registry.execute(COMMAND_IDS.FILE_PRINT);
    });
    expect(await screen.findByTestId("print-options-dialog")).toBeInTheDocument();
    const surface = await screen.findByTestId("print-surface");
    expect(surface.closest(".app-shell")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(document.querySelector(".mw-print")).toBeNull();
    });
  });

  it("opens palette via command.palette registry command", async () => {
    await renderShell();
    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.COMMAND_PALETTE);
    });
    expect(screen.getByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();
  });

  it("hides TabStrip and Toolbar in Settings and restores them in Explorer and Search", async () => {
    await renderShell();
    expect(screen.getByRole("tablist", { name: "Document tabs" })).toBeInTheDocument();
    expect(screen.getByRole("toolbar", { name: "Toolbar" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Activity" })).toBeInTheDocument();
    expect(screen.getByRole("contentinfo", { name: "Status" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-detail")).toBeInTheDocument();
    expect(
      screen.queryByRole("tablist", { name: "Document tabs" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("toolbar", { name: "Toolbar" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Activity" })).toBeInTheDocument();
    expect(screen.getByRole("contentinfo", { name: "Status" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Explorer" }));
    expect(screen.queryByTestId("settings-detail")).not.toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Document tabs" })).toBeInTheDocument();
    expect(screen.getByRole("toolbar", { name: "Toolbar" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("heading", { name: "Search" })).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Document tabs" })).toBeInTheDocument();
    expect(screen.getByRole("toolbar", { name: "Toolbar" })).toBeInTheDocument();
  });

  it("focuses settings search via requestSettingsFocus rAF when Settings opens (S2)", async () => {
    await renderShell();
    await act(async () => {
      requestSettingsFocus();
    });
    const search = await screen.findByLabelText("Search settings");
    await waitFor(() => {
      expect(search).toHaveFocus();
    });
  });

  it("opens settings via ActivityRail and view.settings command", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("settings-detail")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Explorer" }));
    expect(screen.queryByTestId("settings-detail")).not.toBeInTheDocument();

    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.VIEW_SETTINGS);
    });
    expect(screen.getByTestId("settings-detail")).toBeInTheDocument();
  });

  it("ensure-opens explorer from Search on reveal-in-tree", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("heading", { name: "Search" })).toBeInTheDocument();
    expect(
      screen.queryByRole("tree", { name: "Workspace file tree" }),
    ).not.toBeInTheDocument();

    await act(async () => {
      requestRevealInTree("/workspace/docs/guide.md");
    });

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Explorer" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("heading", { name: "Search" })).not.toBeInTheDocument();
  });

  it("keeps document host mounted but hidden while settings is open", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const host = document.querySelector(".content-region__document-host");
    expect(host).toBeTruthy();
    expect(host).toHaveAttribute("hidden");
    expect(host).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("settings-detail")).toBeInTheDocument();
  });

  it.each(["en", "ru"] as const)(
    "starts directly in the shell with fresh defaults in %s",
    async (locale) => {
      await renderShell({ ...DEFAULT_APP_SETTINGS_V1, locale }, locale);
      expect(screen.getByRole("main")).toBeInTheDocument();
      expect(screen.queryByTestId("onboarding-dialog")).not.toBeInTheDocument();
    },
  );

  it.each([false, true])(
    "does not auto-open onboarding with persisted dismissal flag %s",
    async (onboardingDismissed) => {
      await renderShell({ ...DEFAULT_APP_SETTINGS_V1, onboardingDismissed });
      expect(screen.queryByTestId("onboarding-dialog")).not.toBeInTheDocument();
    },
  );

  it("does not reopen onboarding when settings reload restores defaults", async () => {
    await renderShell({
      ...DEFAULT_APP_SETTINGS_V1,
      onboardingDismissed: true,
    });
    const loadSettings = vi.spyOn(settingsStore, "load").mockResolvedValue({
      settings: DEFAULT_APP_SETTINGS_V1,
      quarantined: false,
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent("settings-updated"));
    });

    expect(loadSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("onboarding-dialog")).not.toBeInTheDocument();
  });

  it("opens and dismisses onboarding via the getting started command", async () => {
    await renderShell();
    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.HELP_GETTING_STARTED);
    });
    expect(screen.getByTestId("onboarding-dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Welcome to Markdown Workspace" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(screen.queryByTestId("onboarding-dialog")).not.toBeInTheDocument();

    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.HELP_GETTING_STARTED);
    });
    expect(screen.getByTestId("onboarding-dialog")).toBeInTheDocument();
  });

  it("opens help hub via help.documentation command", async () => {
    await renderShell();
    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.HELP_DOCUMENTATION);
    });
    expect(screen.getByTestId("help-hub-dialog")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Help" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Shortcuts" }));
    expect(screen.getByLabelText("Search shortcuts")).toBeInTheDocument();
  });

  it("restores onboarding from help getting started", async () => {
    await renderShell();
    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.HELP_DOCUMENTATION);
    });
    fireEvent.click(screen.getByRole("button", { name: "Getting started" }));
    expect(screen.queryByTestId("help-hub-dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("onboarding-dialog")).toBeInTheDocument();
  });

  it("closes onboarding when About opens", async () => {
    await renderShell();
    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.HELP_GETTING_STARTED);
    });
    expect(screen.getByTestId("onboarding-dialog")).toBeInTheDocument();
    act(() => {
      requestAboutFocus();
    });
    expect(screen.queryByTestId("onboarding-dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("about-dialog")).toBeInTheDocument();
  });
});
