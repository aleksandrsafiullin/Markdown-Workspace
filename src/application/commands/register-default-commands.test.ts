import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { history } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { COMMAND_IDS } from "./command-ids";
import { getCommandRegistry, resetCommandRegistryForTests } from "./command-registry";
import { registerDefaultCommands } from "./register-default-commands";
import { EXPECTED_MENU_ACCEL_BINDINGS, modShortcutToMuda } from "./menu-shortcut-map";
import { initI18n } from "../../infrastructure/localization/init-i18n";
import * as isTauriModule from "../../infrastructure/tauri/is-tauri";
import { PRINT_VIEW_FOCUS_EVENT } from "../print/print-view-focus";
import { closedTabStack } from "../documents/closed-tab-stack";
import type { DocumentService } from "../documents/document-service";
import {
  clearActiveEditorView,
  setActiveEditorView,
  setCommandEnablementRefresh,
} from "../editor/editor-format-bridge";
import { EXTERNAL_CHANGE_NONE } from "../../domain/conflict/external-change";
import type { DocumentSession } from "../../domain/document/types";

describe("registerDefaultCommands availability", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
  });

  afterEach(() => {
    resetCommandRegistryForTests();
    closedTabStack.clear();
    setCommandEnablementRefresh(null);
    clearActiveEditorView();
    vi.restoreAllMocks();
  });

  it("registers every COMMAND_IDS value with category and shortcuts", () => {
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
      onThemeChange: async () => undefined,
      onToggleEditorPreference: async () => undefined,
    });

    for (const id of Object.values(COMMAND_IDS)) {
      const command = registry.get(id);
      expect(command, `missing command ${id}`).toBeDefined();
      expect(command!.category.length).toBeGreaterThan(0);
      expect(Array.isArray(command!.shortcuts)).toBe(true);
      expect(command!.label.length).toBeGreaterThan(0);
      if (!command!.enabled) {
        expect(command!.disabledReason?.length).toBeGreaterThan(0);
      }
    }

    expect(registry.get(COMMAND_IDS.FORMAT_BOLD)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_ITALIC)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_STRIKETHROUGH)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_INLINE_CODE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_FENCED_CODE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_LINK)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_IMAGE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_BLOCKQUOTE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_ORDERED_LIST)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_UNORDERED_LIST)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_TASK_LIST)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_HEADING1)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_HEADING2)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_HEADING3)).toBeDefined();
    const registeredIds: readonly string[] = registry
      .list()
      .map((command) => command.id);
    expect(registeredIds).not.toContain("format.heading4");
    expect(registeredIds).not.toContain("format.heading5");
    expect(registeredIds).not.toContain("format.heading6");
    expect(registry.get(COMMAND_IDS.FORMAT_HORIZONTAL_RULE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_TABLE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_INLINE_MATH)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_DISPLAY_MATH)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_MERMAID_FENCE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_FOOTNOTE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_HTML_DETAILS)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_SUPERSCRIPT)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_SUBSCRIPT)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_ALERT_NOTE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_ALERT_TIP)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_ALERT_IMPORTANT)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_ALERT_WARNING)).toBeDefined();
    expect(registry.get(COMMAND_IDS.FORMAT_ALERT_CAUTION)).toBeDefined();
    expect(registry.get(COMMAND_IDS.COMMAND_PALETTE)).toBeDefined();
    expect(registry.get(COMMAND_IDS.VIEW_TOGGLE_PREVIEW)).toBeDefined();
    expect(registry.get(COMMAND_IDS.VIEW_TOGGLE_EDITOR)).toBeDefined();
    expect(registry.get(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)).toBeDefined();
    expect(registry.get(COMMAND_IDS.VIEW_PANES_PREVIEW_ONLY)).toBeDefined();
    expect(registry.get(COMMAND_IDS.VIEW_PANES_BOTH)).toBeDefined();
    expect(registry.get(COMMAND_IDS.VIEW_PANES_EDITOR_ONLY)).toBeDefined();
    expect(registry.get(COMMAND_IDS.EDITOR_TOGGLE_LINE_WRAP)).toBeDefined();
    expect(registry.get(COMMAND_IDS.EDITOR_TOGGLE_LINE_NUMBERS)).toBeDefined();
    expect(registry.get(COMMAND_IDS.EDITOR_TOGGLE_ACTIVE_LINE_HIGHLIGHT)).toBeDefined();
  });

  it("has no duplicate primary shortcuts across registry.list() (W7)", () => {
    registerDefaultCommands({
      onUnavailable: () => undefined,
      onThemeChange: async () => undefined,
    });
    const registry = getCommandRegistry();
    const seen = new Map<string, string>();

    for (const command of registry.list()) {
      const primary = command.shortcuts[0];
      if (!primary) {
        continue;
      }
      const existing = seen.get(primary);
      expect(
        existing,
        `duplicate shortcut ${primary} on ${command.id} and ${existing}`,
      ).toBeUndefined();
      seen.set(primary, command.id);
    }

    const quickOpen = registry.get(COMMAND_IDS.QUICK_OPEN)?.shortcuts[0];
    const palette = registry.get(COMMAND_IDS.COMMAND_PALETTE)?.shortcuts[0];
    expect(quickOpen).toBe("Mod+P");
    expect(palette).toBe("Mod+Shift+P");
    expect(quickOpen).not.toBe(palette);

    // Format policy: unique primaries assigned; palette-only stay empty.
    expect(registry.get(COMMAND_IDS.FORMAT_BOLD)?.shortcuts).toEqual([
      "Mod+B",
      "Mod+Shift+B",
    ]);
    expect(registry.get(COMMAND_IDS.FORMAT_INLINE_CODE)?.shortcuts).toEqual(["Mod+E"]);
    expect(registry.get(COMMAND_IDS.FORMAT_HEADING1)?.shortcuts).toEqual(["Mod+Alt+1"]);
    expect(registry.get(COMMAND_IDS.FORMAT_HEADING2)?.shortcuts).toEqual(["Mod+Alt+2"]);
    expect(registry.get(COMMAND_IDS.FORMAT_HEADING3)?.shortcuts).toEqual(["Mod+Alt+3"]);
    expect(registry.get(COMMAND_IDS.FORMAT_TABLE)?.shortcuts).toEqual([]);
    expect(registry.get(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR)?.shortcuts).toEqual([
      "Mod+Alt+B",
    ]);
  });

  it("refreshes labels and disabled reasons without resetting commands", async () => {
    const registry = registerDefaultCommands({ onUnavailable: () => undefined });
    const open = registry.get(COMMAND_IDS.FILE_OPEN);
    await initI18n("es");
    expect(registry.get(COMMAND_IDS.FILE_OPEN)?.label).toMatch(/Abrir/);
    expect(registry.get(COMMAND_IDS.FILE_OPEN)?.handler).toBe(open?.handler);
    expect(registry.get(COMMAND_IDS.FILE_OPEN)?.disabledReason).not.toBe(
      open?.disabledReason,
    );
  });

  it("keeps registry primary shortcuts aligned with native menu accel snapshot", () => {
    registerDefaultCommands({
      onUnavailable: () => undefined,
      onThemeChange: async () => undefined,
    });
    const registry = getCommandRegistry();
    for (const binding of EXPECTED_MENU_ACCEL_BINDINGS) {
      const command = registry.get(binding.id);
      expect(command?.shortcuts[0], binding.id).toBe(binding.modShortcut);
      expect(modShortcutToMuda(binding.modShortcut)).toBe(binding.muda);
    }
  });

  it("binds print to Mod+Alt+P without colliding with quick open or the palette", () => {
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
    });
    const print = registry.get(COMMAND_IDS.FILE_PRINT);
    expect(print?.shortcuts).toEqual(["Mod+Alt+P"]);
    expect(print?.category).toBe("file");
    expect(print?.shortcuts[0]).not.toBe(
      registry.get(COMMAND_IDS.QUICK_OPEN)?.shortcuts[0],
    );
    expect(print?.shortcuts[0]).not.toBe(
      registry.get(COMMAND_IDS.COMMAND_PALETTE)?.shortcuts[0],
    );
    // No active document at registration time (like export).
    expect(registry.isEnabled(COMMAND_IDS.FILE_PRINT)).toBe(false);
    expect(registry.get(COMMAND_IDS.FILE_PRINT)?.disabledReason).toBe(
      "No active document",
    );
  });

  it("dispatches the print focus event when print is enabled", async () => {
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
    });
    registry.setEnabled(COMMAND_IDS.FILE_PRINT, true);
    const events: string[] = [];
    const listener = () => events.push("print");
    window.addEventListener(PRINT_VIEW_FOCUS_EVENT, listener);
    try {
      await registry.execute(COMMAND_IDS.FILE_PRINT);
    } finally {
      window.removeEventListener(PRINT_VIEW_FOCUS_EVENT, listener);
    }
    expect(events).toEqual(["print"]);
  });

  it("surfaces disabledReason via execute", async () => {
    const messages: string[] = [];
    registerDefaultCommands({
      onUnavailable: (message) => messages.push(message),
    });
    const registry = getCommandRegistry();
    await registry.execute(COMMAND_IDS.EDIT_FIND);
    expect(messages).toEqual(["No active document"]);
  });

  it("surfaces save disabledReason exactly (no unavailable wrapping)", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const messages: string[] = [];
    registerDefaultCommands({
      onUnavailable: (message) => messages.push(message),
    });
    await getCommandRegistry().execute(COMMAND_IDS.FILE_SAVE);
    expect(messages).toEqual(["No active document"]);
    expect(messages[0]).not.toMatch(/is not yet available/);
  });

  it("keeps edit clipboard commands disabled with editor focus reason", async () => {
    const messages: string[] = [];
    registerDefaultCommands({
      onUnavailable: (message) => messages.push(message),
      onThemeChange: async () => undefined,
    });
    const registry = getCommandRegistry();
    for (const id of [
      COMMAND_IDS.EDIT_CUT,
      COMMAND_IDS.EDIT_COPY,
      COMMAND_IDS.EDIT_PASTE,
    ]) {
      expect(registry.isEnabled(id)).toBe(false);
      expect(registry.get(id)?.disabledReason).toBe("Writing surface required");
    }
    await registry.execute(COMMAND_IDS.EDIT_CUT);
    expect(messages).toContain("Writing surface required");
    expect(messages.every((message) => !/is not yet available/.test(message))).toBe(
      true,
    );
  });

  it("disables undo/redo without an active editor view", async () => {
    const messages: string[] = [];
    const activeDoc = {
      id: "doc-1",
      text: "hello",
      isReadOnly: false,
      editorVisible: true,
      previewVisible: true,
      externalChange: EXTERNAL_CHANGE_NONE,
    } as unknown as DocumentSession;
    const registry = registerDefaultCommands({
      onUnavailable: (message) => messages.push(message),
      documentService: {
        getActiveDocument: () => activeDoc,
        getCollection: () => ({ documents: [activeDoc], activeId: activeDoc.id }),
        subscribe: () => () => undefined,
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
      "Writing surface required",
    );
    expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(false);
    await registry.execute(COMMAND_IDS.EDIT_UNDO);
    expect(messages).toContain("Writing surface required");
  });

  it("undo/redo handlers apply CM history on the active editor", async () => {
    const parent = document.createElement("div");
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "hello",
        extensions: [history()],
      }),
    });
    view.dispatch({ changes: { from: 5, insert: "!" } });
    setActiveEditorView(view);

    const activeDoc = {
      id: "doc-1",
      text: "hello!",
      isReadOnly: false,
      editorVisible: true,
      previewVisible: true,
      externalChange: EXTERNAL_CHANGE_NONE,
    } as unknown as DocumentSession;

    try {
      const registry = registerDefaultCommands({
        onUnavailable: () => undefined,
        documentService: {
          getActiveDocument: () => activeDoc,
          getCollection: () => ({ documents: [activeDoc], activeId: activeDoc.id }),
          subscribe: () => () => undefined,
        } as unknown as DocumentService,
      });
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(true);
      expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(false);
      await registry.execute(COMMAND_IDS.EDIT_UNDO);
      expect(view.state.doc.toString()).toBe("hello");
      setActiveEditorView(view);
      expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(true);
      await registry.execute(COMMAND_IDS.EDIT_REDO);
      expect(view.state.doc.toString()).toBe("hello!");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("executes editor preference toggles via injected handler", async () => {
    const toggled: string[] = [];
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
      onToggleEditorPreference: async (key) => {
        toggled.push(key);
      },
    });

    expect(registry.isEnabled(COMMAND_IDS.EDITOR_TOGGLE_LINE_WRAP)).toBe(true);
    await registry.execute(COMMAND_IDS.EDITOR_TOGGLE_LINE_WRAP);
    await registry.execute(COMMAND_IDS.EDITOR_TOGGLE_LINE_NUMBERS);
    await registry.execute(COMMAND_IDS.EDITOR_TOGGLE_ACTIVE_LINE_HIGHLIGHT);
    expect(toggled).toEqual(["lineWrapping", "lineNumbers", "highlightActiveLine"]);
  });

  it("toggles ephemeral unsaved-highlight UI store from the view command", async () => {
    const { getUnsavedHighlightEnabled, resetUnsavedHighlightUiStoreForTests } =
      await import("../editor/unsaved-highlight-ui-store");
    resetUnsavedHighlightUiStoreForTests();
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
    });
    registry.setEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT, true);
    expect(getUnsavedHighlightEnabled()).toBe(false);
    await registry.execute(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT);
    expect(getUnsavedHighlightEnabled()).toBe(true);
    expect(registry.get(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)?.label).toBe(
      "Show unsaved changes",
    );
    await registry.execute(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT);
    expect(getUnsavedHighlightEnabled()).toBe(false);
    resetUnsavedHighlightUiStoreForTests();
  });

  it("reopen peeks until open succeeds; failed open leaves stack", async () => {
    closedTabStack.push("/tmp/gone.md");
    const openPath = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "doc-1" });
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
      documentService: {
        openPath,
        getActiveDocument: () => null,
        getCollection: () => ({ documents: [], activeId: null }),
        subscribe: () => () => undefined,
      } as unknown as DocumentService,
    });
    registry.setEnabled(COMMAND_IDS.FILE_REOPEN_CLOSED_TAB, true);

    await registry.execute(COMMAND_IDS.FILE_REOPEN_CLOSED_TAB);
    expect(closedTabStack.peek()).toBe("/tmp/gone.md");
    expect(openPath).toHaveBeenCalledTimes(1);

    await registry.execute(COMMAND_IDS.FILE_REOPEN_CLOSED_TAB);
    expect(closedTabStack.isEmpty()).toBe(true);
    expect(openPath).toHaveBeenCalledTimes(2);
  });

  it("format bold uses editor selection bridge and does not call applyChange", async () => {
    const applyChange = vi.fn();
    const parent = document.createElement("div");
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "hello world",
        selection: EditorSelection.single(0, 5),
      }),
    });
    setActiveEditorView(view);

    const activeDoc = {
      id: "doc-1",
      text: "stale store text that must not be used",
      isReadOnly: false,
      externalChange: EXTERNAL_CHANGE_NONE,
    } as unknown as DocumentSession;

    try {
      const registry = registerDefaultCommands({
        onUnavailable: () => undefined,
        documentService: {
          getActiveDocument: () => activeDoc,
          applyChange,
          getCollection: () => ({ documents: [], activeId: null }),
          subscribe: () => () => undefined,
        } as unknown as DocumentService,
      });
      registry.setEnabled(COMMAND_IDS.FORMAT_BOLD, true);
      await registry.execute(COMMAND_IDS.FORMAT_BOLD);
      expect(applyChange).not.toHaveBeenCalled();
      expect(view.state.doc.toString()).toBe("**hello** world");
      expect(view.state.selection.main.from).toBe(2);
      expect(view.state.selection.main.to).toBe(7);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("format bold is a no-op without a registered editor view", async () => {
    const applyChange = vi.fn();
    const activeDoc = {
      id: "doc-1",
      text: "hello world",
      isReadOnly: false,
      externalChange: EXTERNAL_CHANGE_NONE,
    } as unknown as DocumentSession;

    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
      documentService: {
        getActiveDocument: () => activeDoc,
        applyChange,
        getCollection: () => ({ documents: [], activeId: null }),
        subscribe: () => () => undefined,
      } as unknown as DocumentService,
    });
    registry.setEnabled(COMMAND_IDS.FORMAT_BOLD, true);
    await registry.execute(COMMAND_IDS.FORMAT_BOLD);
    expect(applyChange).not.toHaveBeenCalled();
  });

  it("enables help.documentation and gates help.about to desktop shell", async () => {
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
    });
    expect(registry.isEnabled(COMMAND_IDS.HELP_DOCUMENTATION)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.HELP_GETTING_STARTED)).toBe(true);
    // jsdom is not Tauri — About requires desktop shell.
    expect(registry.isEnabled(COMMAND_IDS.HELP_ABOUT)).toBe(false);
    expect(registry.get(COMMAND_IDS.HELP_ABOUT)?.disabledReason).toMatch(
      /desktop app/i,
    );
    // Window palette handlers require Tauri shell (jsdom → disabled).
    expect(registry.isEnabled(COMMAND_IDS.WINDOW_MINIMIZE)).toBe(false);
    expect(registry.get(COMMAND_IDS.WINDOW_MINIMIZE)?.disabledReason).toMatch(
      /desktop app/i,
    );
    // WF-04: Save*/Open Folder are not desktop-gated; WINDOW/ABOUT remain desktop-only.
    // Without document/workspace services, Save starts disabled for no-active-document.
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE)).toBe(false);
    expect(registry.get(COMMAND_IDS.FILE_SAVE)?.disabledReason).toBe(
      "No active document",
    );
    expect(registry.isEnabled(COMMAND_IDS.FILE_OPEN_FOLDER)).toBe(false);
    expect(
      registry.get(COMMAND_IDS.FILE_OPEN_FOLDER)?.disabledReason ?? "",
    ).not.toMatch(/desktop app/i);
    // FILE_OPEN must not be desktop-gated (may still be disabled without service).
    expect(registry.get(COMMAND_IDS.FILE_OPEN)?.disabledReason ?? "").not.toMatch(
      /desktop app/i,
    );
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_FIND)?.disabledReason).toBe(
      "No active document",
    );
    expect(registry.get(COMMAND_IDS.VIEW_SETTINGS)?.shortcuts).toEqual(["Mod+,"]);
    expect(registry.get(COMMAND_IDS.VIEW_PANES_PREVIEW_ONLY)?.shortcuts).toEqual([
      "Mod+1",
    ]);
    expect(registry.get(COMMAND_IDS.VIEW_PANES_BOTH)?.shortcuts).toEqual(["Mod+2"]);
    expect(registry.get(COMMAND_IDS.VIEW_PANES_EDITOR_ONLY)?.shortcuts).toEqual([
      "Mod+3",
    ]);
    expect(registry.get(COMMAND_IDS.FILE_SAVE_ALL)?.shortcuts).toEqual(["Mod+Alt+S"]);
    expect(registry.get(COMMAND_IDS.FILE_REOPEN_CLOSED_TAB)?.shortcuts).toEqual([
      "Mod+Shift+T",
    ]);
  });

  it("format alert commands insert GitHub alert markdown via execute (palette path)", async () => {
    const applyChange = vi.fn();
    const parent = document.createElement("div");
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "hello",
        selection: EditorSelection.single(5),
      }),
    });
    setActiveEditorView(view);

    const activeDoc = {
      id: "doc-1",
      text: "stale store text that must not be used",
      isReadOnly: false,
      externalChange: EXTERNAL_CHANGE_NONE,
    } as unknown as DocumentSession;

    const cases = [
      [COMMAND_IDS.FORMAT_ALERT_NOTE, "NOTE"],
      [COMMAND_IDS.FORMAT_ALERT_TIP, "TIP"],
      [COMMAND_IDS.FORMAT_ALERT_IMPORTANT, "IMPORTANT"],
      [COMMAND_IDS.FORMAT_ALERT_WARNING, "WARNING"],
      [COMMAND_IDS.FORMAT_ALERT_CAUTION, "CAUTION"],
    ] as const;

    try {
      const registry = registerDefaultCommands({
        onUnavailable: () => undefined,
        documentService: {
          getActiveDocument: () => activeDoc,
          applyChange,
          getCollection: () => ({ documents: [], activeId: null }),
          subscribe: () => () => undefined,
        } as unknown as DocumentService,
      });

      for (const [id, kind] of cases) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: "hello" },
          selection: EditorSelection.single(5),
        });
        registry.setEnabled(id, true);
        const ok = await registry.execute(id);
        expect(ok).toBe(true);
        expect(applyChange).not.toHaveBeenCalled();
        expect(view.state.doc.toString()).toBe(`hello\n\n> [!${kind}]\n> `);
      }
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });
});
