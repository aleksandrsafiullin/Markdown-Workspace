import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { DocumentSession } from "../../domain/document/types";
import { initI18n } from "../../infrastructure/localization/init-i18n";
import * as isTauriModule from "../../infrastructure/tauri/is-tauri";
import type { DocumentService } from "../documents/document-service";
import {
  clearActiveEditorView,
  setActiveEditorView,
  setCommandEnablementRefresh,
} from "../editor/editor-format-bridge";
import type { NavigationHistoryService } from "../navigation/navigation-history-service";
import { COMMAND_IDS } from "./command-ids";
import { CommandRegistry } from "./command-registry";
import {
  syncCommandEnablement,
  wireCommandEnablementSync,
} from "./sync-command-enablement";

function stubDoc(overrides: Partial<DocumentSession> = {}): DocumentSession {
  return {
    id: "doc-1",
    location: null,
    displayName: "Untitled",
    text: "hello",
    baseText: "hello",
    diskFingerprint: null,
    encoding: "utf-8",
    lineEnding: "lf",
    hadFinalNewline: true,
    isDirty: false,
    isReadOnly: false,
    editorVisible: true,
    previewVisible: true,
    externalChange: { kind: "none" },
    recoveryRevision: 0,
    lastExplicitSaveAtMs: null,
    ...overrides,
  };
}

function registerTargets(registry: CommandRegistry): void {
  const ids = [
    COMMAND_IDS.FILE_OPEN,
    COMMAND_IDS.FILE_OPEN_FOLDER,
    COMMAND_IDS.FILE_SAVE,
    COMMAND_IDS.FILE_SAVE_AS,
    COMMAND_IDS.FILE_SAVE_ALL,
    COMMAND_IDS.FILE_EXPORT_HTML,
    COMMAND_IDS.FILE_PRINT,
    COMMAND_IDS.FILE_CLOSE,
    COMMAND_IDS.FILE_REOPEN_CLOSED_TAB,
    COMMAND_IDS.FILE_REVEAL_IN_OS,
    COMMAND_IDS.WORK_REVEAL_IN_TREE,
    COMMAND_IDS.EDIT_FIND,
    COMMAND_IDS.FORMAT_BOLD,
    COMMAND_IDS.VIEW_TOGGLE_EDITOR,
    COMMAND_IDS.VIEW_TOGGLE_PREVIEW,
    COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
    COMMAND_IDS.VIEW_PANES_PREVIEW_ONLY,
    COMMAND_IDS.VIEW_PANES_BOTH,
    COMMAND_IDS.VIEW_PANES_EDITOR_ONLY,
    COMMAND_IDS.EDIT_UNDO,
    COMMAND_IDS.EDIT_REDO,
    COMMAND_IDS.EDIT_CUT,
    COMMAND_IDS.EDIT_COPY,
    COMMAND_IDS.EDIT_PASTE,
    COMMAND_IDS.NAVIGATE_BACK,
    COMMAND_IDS.NAVIGATE_FORWARD,
    COMMAND_IDS.WINDOW_MINIMIZE,
    COMMAND_IDS.WINDOW_ZOOM,
    COMMAND_IDS.HELP_ABOUT,
  ] as const;

  for (const id of ids) {
    registry.register({
      id,
      label: id,
      category: "file",
      shortcuts: [],
      enabled: true,
      handler: () => undefined,
    });
  }
}

function createHistoryView(doc: string): EditorView {
  const parent = document.createElement("div");
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [history()],
    }),
  });
}

function stubService(doc: DocumentSession | null): DocumentService {
  return {
    getActiveDocument: () => doc,
    getCollection: () =>
      doc ? { documents: [doc], activeId: doc.id } : { documents: [], activeId: null },
    subscribe: () => () => undefined,
  } as unknown as DocumentService;
}

describe("syncCommandEnablement", () => {
  beforeEach(async () => {
    await initI18n("en");
    // Desktop default so dirty/active gating tests stay authoritative.
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
  });

  afterEach(() => {
    setCommandEnablementRefresh(null);
    clearActiveEditorView();
    vi.restoreAllMocks();
  });

  it("disables save/format/pane commands when there is no active document", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const documentService = {
      getActiveDocument: () => null,
      getCollection: () => ({ documents: [], activeId: null }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });

    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE)).toBe(false);
    expect(registry.get(COMMAND_IDS.FILE_SAVE)?.disabledReason).toBe(
      "No active document",
    );
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_PANES_BOTH)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_EDITOR)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
      "No active document",
    );
    expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_CUT)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_CUT)?.disabledReason).toBe(
      "Writing surface required",
    );
    expect(registry.isEnabled(COMMAND_IDS.FILE_PRINT)).toBe(false);
    expect(registry.get(COMMAND_IDS.FILE_PRINT)?.disabledReason).toBe(
      "No active document",
    );
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_ALL)).toBe(false);
  });

  it("keeps pane presets enabled on conflict; disables save and format", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const conflicted = stubDoc({
      isDirty: true,
      externalChange: {
        kind: "conflict",
        baseText: "base",
        localText: "local",
        diskText: "disk",
        diskFingerprint: {
          byteLength: 4,
          modifiedAtMs: 2,
          contentHash: "disk",
        },
      },
    });
    const documentService = {
      getActiveDocument: () => conflicted,
      getCollection: () => ({ documents: [conflicted], activeId: conflicted.id }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });

    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE)).toBe(false);
    expect(registry.get(COMMAND_IDS.FILE_SAVE)?.disabledReason).toBe(
      "Resolve conflict first",
    );
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
      "Resolve conflict first",
    );
    expect(registry.isEnabled(COMMAND_IDS.FILE_CLOSE)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_PANES_BOTH)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_EDITOR)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_PREVIEW)).toBe(true);
    // Print and export stay available on conflict, like close.
    expect(registry.isEnabled(COMMAND_IDS.FILE_EXPORT_HTML)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_PRINT)).toBe(true);
    // Save All skips conflicted — still disabled when only conflicted dirty docs.
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_ALL)).toBe(false);
  });

  it("disables save and format when document is read-only", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const readOnly = stubDoc({ isReadOnly: true });
    const documentService = {
      getActiveDocument: () => readOnly,
      getCollection: () => ({ documents: [readOnly], activeId: readOnly.id }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });

    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE)).toBe(false);
    expect(registry.get(COMMAND_IDS.FILE_SAVE)?.disabledReason).toBe(
      "Document is read-only",
    );
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
      "Document is read-only",
    );
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_AS)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_PANES_EDITOR_ONLY)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_PRINT)).toBe(true);
  });

  it("enables print for an editable active document", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const documentService = {
      getActiveDocument: () => stubDoc(),
      getCollection: () => ({ documents: [stubDoc()], activeId: "doc-1" }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });

    expect(registry.isEnabled(COMMAND_IDS.FILE_PRINT)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_EXPORT_HTML)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_ALL)).toBe(false);
  });

  it("SVG-04: disables FORMAT_* / EXPORT / PRINT for SVG tabs; keeps Save/Find", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const svgDoc = stubDoc({
      displayName: "icon.svg",
      location: { canonicalPath: "/tmp/icon.svg", displayPath: "icon.svg" },
      text: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      baseText: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
    const documentService = {
      getActiveDocument: () => svgDoc,
      getCollection: () => ({ documents: [svgDoc], activeId: svgDoc.id }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });

    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_AS)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(false);
    expect(registry.get(COMMAND_IDS.FORMAT_BOLD)?.disabledReason).toBe(
      "Not available yet",
    );
    expect(registry.isEnabled(COMMAND_IDS.FILE_EXPORT_HTML)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.FILE_PRINT)).toBe(false);
    expect(registry.get(COMMAND_IDS.FILE_PRINT)?.disabledReason).toBe(
      "Not available yet",
    );
  });

  it("SVG-04: still disables EXPORT/PRINT for SVG when conflicted", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const conflictedSvg = stubDoc({
      displayName: "icon.svg",
      isDirty: true,
      externalChange: {
        kind: "conflict",
        baseText: "base",
        localText: "local",
        diskText: "disk",
        diskFingerprint: {
          byteLength: 4,
          modifiedAtMs: 2,
          contentHash: "disk",
        },
      },
    });
    syncCommandEnablement({
      registry,
      documentService: {
        getActiveDocument: () => conflictedSvg,
        getCollection: () => ({
          documents: [conflictedSvg],
          activeId: conflictedSvg.id,
        }),
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.FILE_EXPORT_HTML)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.FILE_PRINT)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(false);
  });

  it("enables document Find in preview and source; unsaved chrome still needs source", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const previewOnly = stubDoc({ editorVisible: false, previewVisible: true });
    const documentService = {
      getActiveDocument: () => previewOnly,
      getCollection: () => ({
        documents: [previewOnly],
        activeId: previewOnly.id,
      }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toMatch(/surface/i);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)).toBe(false);
    expect(
      registry.get(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)?.disabledReason,
    ).toMatch(/source pane/i);

    const editorOnly = stubDoc({ editorVisible: true, previewVisible: false });
    syncCommandEnablement({
      registry,
      documentService: {
        getActiveDocument: () => editorOnly,
        getCollection: () => ({
          documents: [editorOnly],
          activeId: editorOnly.id,
        }),
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)).toBe(true);
  });

  it("enables Find for read-only preview; disables it on conflict", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const previewOnly = stubDoc({
      editorVisible: false,
      previewVisible: true,
      isReadOnly: true,
    });
    const sync = (active: DocumentSession) =>
      syncCommandEnablement({
        registry,
        documentService: {
          getActiveDocument: () => active,
          getCollection: () => ({ documents: [active], activeId: active.id }),
        } as unknown as DocumentService,
      });
    sync(previewOnly);
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(true);
    sync({
      ...previewOnly,
      externalChange: {
        kind: "conflict",
        baseText: "base",
        localText: "local",
        diskText: "changed",
        diskFingerprint: { byteLength: 7, modifiedAtMs: 2, contentHash: "disk" },
      },
    });
    expect(registry.isEnabled(COMMAND_IDS.EDIT_FIND)).toBe(false);
  });

  it("disables view.toggle-unsaved-highlight when no active document", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    syncCommandEnablement({
      registry,
      documentService: {
        getActiveDocument: () => null,
        getCollection: () => ({ documents: [], activeId: null }),
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)).toBe(false);
    expect(
      registry.get(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT)?.disabledReason,
    ).toMatch(/no active document/i);
  });

  it("enables format.* in rendered preview and source when editable", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const previewOnly = stubDoc({ editorVisible: false, previewVisible: true });
    syncCommandEnablement({
      registry,
      documentService: {
        getActiveDocument: () => previewOnly,
        getCollection: () => ({
          documents: [previewOnly],
          activeId: previewOnly.id,
        }),
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(true);

    const both = stubDoc({ editorVisible: true, previewVisible: true });
    syncCommandEnablement({
      registry,
      documentService: {
        getActiveDocument: () => both,
        getCollection: () => ({ documents: [both], activeId: both.id }),
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(true);
  });

  it("enables shared undo/redo history while source is hidden", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const doc = stubDoc({ editorVisible: false, previewVisible: true });
    const view = createHistoryView("hello");
    setActiveEditorView(view);
    try {
      view.dispatch({ changes: { from: 5, insert: "!" } });
      syncCommandEnablement({ registry, documentService: stubService(doc) });
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(true);
      undo(view);
      syncCommandEnablement({ registry, documentService: stubService(doc) });
      expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(true);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("W4: disables toggle when pane is sole visible; presets stay enabled", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);

    const editorOnly = stubDoc({ editorVisible: true, previewVisible: false });
    syncCommandEnablement({
      registry,
      documentService: {
        getActiveDocument: () => editorOnly,
        getCollection: () => ({
          documents: [editorOnly],
          activeId: editorOnly.id,
        }),
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_EDITOR)).toBe(false);
    expect(registry.get(COMMAND_IDS.VIEW_TOGGLE_EDITOR)?.disabledReason).toMatch(
      /at least one pane/i,
    );
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_PREVIEW)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_PANES_PREVIEW_ONLY)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_PANES_BOTH)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_PANES_EDITOR_ONLY)).toBe(true);

    const previewOnly = stubDoc({ editorVisible: false, previewVisible: true });
    syncCommandEnablement({
      registry,
      documentService: {
        getActiveDocument: () => previewOnly,
        getCollection: () => ({
          documents: [previewOnly],
          activeId: previewOnly.id,
        }),
      } as unknown as DocumentService,
    });
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_PREVIEW)).toBe(false);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_EDITOR)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.VIEW_PANES_BOTH)).toBe(true);
  });

  it("enables save-all only when a dirty non-conflicted doc exists", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const dirty = stubDoc({ isDirty: true, text: "changed" });
    const documentService = {
      getActiveDocument: () => dirty,
      getCollection: () => ({ documents: [dirty], activeId: dirty.id }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_ALL)).toBe(true);
  });

  it("on web keeps Save*/Open Folder under normal gating; WINDOW/ABOUT stay desktop-only", () => {
    vi.mocked(isTauriModule.isTauri).mockReturnValue(false);
    const registry = new CommandRegistry();
    registerTargets(registry);
    const dirty = stubDoc({ isDirty: true, text: "changed" });
    const documentService = {
      getActiveDocument: () => dirty,
      getCollection: () => ({ documents: [dirty], activeId: dirty.id }),
    } as unknown as DocumentService;

    syncCommandEnablement({ registry, documentService });

    const desktop = "Available in the desktop app only";
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_AS)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_SAVE_ALL)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_OPEN_FOLDER)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.FILE_OPEN)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.WINDOW_MINIMIZE)).toBe(false);
    expect(registry.get(COMMAND_IDS.WINDOW_MINIMIZE)?.disabledReason).toBe(desktop);
    expect(registry.isEnabled(COMMAND_IDS.HELP_ABOUT)).toBe(false);
    expect(registry.get(COMMAND_IDS.HELP_ABOUT)?.disabledReason).toBe(desktop);
  });

  it("syncs navigation back/forward enablement", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const navigationHistory = {
      canGoBack: () => true,
      canGoForward: () => false,
    } as unknown as NavigationHistoryService;

    syncCommandEnablement({ registry, navigationHistory });

    expect(registry.isEnabled(COMMAND_IDS.NAVIGATE_BACK)).toBe(true);
    expect(registry.isEnabled(COMMAND_IDS.NAVIGATE_FORWARD)).toBe(false);
    expect(registry.get(COMMAND_IDS.NAVIGATE_FORWARD)?.disabledReason).toBe(
      "Nothing to go forward to",
    );
  });

  it("disables undo/redo when there is no active editor view", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    syncCommandEnablement({ registry, documentService: stubService(stubDoc()) });
    expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
      "Writing surface required",
    );
    expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_REDO)?.disabledReason).toBe(
      "Writing surface required",
    );
    expect(registry.isEnabled(COMMAND_IDS.EDIT_CUT)).toBe(false);
    expect(registry.get(COMMAND_IDS.EDIT_CUT)?.disabledReason).toBe(
      "Writing surface required",
    );
  });

  it("disables undo/redo at history depth 0; enables undo when undoDepth > 0", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const view = createHistoryView("hello");
    setActiveEditorView(view);
    try {
      syncCommandEnablement({ registry, documentService: stubService(stubDoc()) });
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
      expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
        "Nothing to undo",
      );
      expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(false);
      expect(registry.get(COMMAND_IDS.EDIT_REDO)?.disabledReason).toBe(
        "Nothing to redo",
      );

      view.dispatch({ changes: { from: 5, insert: "!" } });
      syncCommandEnablement({ registry, documentService: stubService(stubDoc()) });
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(true);
      expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(false);
      expect(registry.get(COMMAND_IDS.EDIT_REDO)?.disabledReason).toBe(
        "Nothing to redo",
      );
      expect(registry.isEnabled(COMMAND_IDS.EDIT_CUT)).toBe(false);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("enables redo when redoDepth > 0 after undo", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const view = createHistoryView("hello");
    setActiveEditorView(view);
    try {
      view.dispatch({ changes: { from: 5, insert: "!" } });
      expect(undo(view)).toBe(true);
      syncCommandEnablement({ registry, documentService: stubService(stubDoc()) });
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
      expect(registry.isEnabled(COMMAND_IDS.EDIT_REDO)).toBe(true);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("W4: set/clear active view refreshes undo enablement via the wire hook", () => {
    const registry = new CommandRegistry();
    registerTargets(registry);
    const view = createHistoryView("hello");
    view.dispatch({ changes: { from: 5, insert: "!" } });
    const cleanup = wireCommandEnablementSync({
      registry,
      documentService: stubService(stubDoc()),
    });
    try {
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
      expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
        "Writing surface required",
      );
      setActiveEditorView(view);
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(true);
      clearActiveEditorView(view);
      expect(registry.isEnabled(COMMAND_IDS.EDIT_UNDO)).toBe(false);
      expect(registry.get(COMMAND_IDS.EDIT_UNDO)?.disabledReason).toBe(
        "Writing surface required",
      );
    } finally {
      cleanup();
      view.destroy();
    }
  });
});
