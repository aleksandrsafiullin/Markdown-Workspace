import { isPreviewEditingLimited } from "../../domain/preview/editable-projection";
import { redoDepth, undoDepth } from "@codemirror/commands";
import { isDocumentInConflict } from "../../domain/document/lifecycle";
import type { DocumentSession } from "../../domain/document/types";
import { isSvgDocumentRef } from "../../domain/document/svg-filename";
import { isPathWithinRoot } from "../../domain/workspace/file-tree";
import { i18n } from "../../infrastructure/localization/init-i18n";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import type { DocumentService } from "../documents/document-service";
import { closedTabStack, type ClosedTabStack } from "../documents/closed-tab-stack";
import {
  getActiveEditorView,
  setCommandEnablementRefresh,
} from "../editor/editor-format-bridge";
import type { NavigationHistoryService } from "../navigation/navigation-history-service";
import type { WorkspaceService } from "../workspace/workspace-service";
import { COMMAND_IDS } from "./command-ids";
import type { CommandRegistry } from "./command-registry";

const FORMAT_IDS = [
  COMMAND_IDS.FORMAT_BOLD,
  COMMAND_IDS.FORMAT_ITALIC,
  COMMAND_IDS.FORMAT_STRIKETHROUGH,
  COMMAND_IDS.FORMAT_INLINE_CODE,
  COMMAND_IDS.FORMAT_FENCED_CODE,
  COMMAND_IDS.FORMAT_LINK,
  COMMAND_IDS.FORMAT_IMAGE,
  COMMAND_IDS.FORMAT_BLOCKQUOTE,
  COMMAND_IDS.FORMAT_ORDERED_LIST,
  COMMAND_IDS.FORMAT_UNORDERED_LIST,
  COMMAND_IDS.FORMAT_TASK_LIST,
  COMMAND_IDS.FORMAT_HEADING1,
  COMMAND_IDS.FORMAT_HEADING2,
  COMMAND_IDS.FORMAT_HEADING3,
  COMMAND_IDS.FORMAT_HORIZONTAL_RULE,
  COMMAND_IDS.FORMAT_TABLE,
  COMMAND_IDS.FORMAT_INLINE_MATH,
  COMMAND_IDS.FORMAT_DISPLAY_MATH,
  COMMAND_IDS.FORMAT_MERMAID_FENCE,
  COMMAND_IDS.FORMAT_FOOTNOTE,
  COMMAND_IDS.FORMAT_HTML_DETAILS,
  COMMAND_IDS.FORMAT_SUPERSCRIPT,
  COMMAND_IDS.FORMAT_SUBSCRIPT,
  COMMAND_IDS.FORMAT_ALERT_NOTE,
  COMMAND_IDS.FORMAT_ALERT_TIP,
  COMMAND_IDS.FORMAT_ALERT_IMPORTANT,
  COMMAND_IDS.FORMAT_ALERT_WARNING,
  COMMAND_IDS.FORMAT_ALERT_CAUTION,
] as const;

/** Pane presets — always enabled when a document is active (W4). */
const VIEW_PANE_PRESET_IDS = [
  COMMAND_IDS.VIEW_PANES_PREVIEW_ONLY,
  COMMAND_IDS.VIEW_PANES_BOTH,
  COMMAND_IDS.VIEW_PANES_EDITOR_ONLY,
] as const;

const EDIT_CLIPBOARD_IDS = [
  COMMAND_IDS.EDIT_CUT,
  COMMAND_IDS.EDIT_COPY,
  COMMAND_IDS.EDIT_PASTE,
] as const;

export interface SyncCommandEnablementOptions {
  readonly registry: CommandRegistry;
  readonly documentService?: DocumentService;
  readonly navigationHistory?: NavigationHistoryService;
  readonly closedTabs?: ClosedTabStack;
  readonly workspaceService?: WorkspaceService;
}

function reason(key: string): string {
  return i18n.t(key as "commands.reasons.noActiveDocument");
}

function hasDirtySavable(documentService: DocumentService): boolean {
  return documentService
    .getCollection()
    .documents.some(
      (doc) => doc.isDirty && !isDocumentInConflict(doc) && !doc.isReadOnly,
    );
}

function activePathInWorkspace(
  documentService: DocumentService | undefined,
  workspaceService: WorkspaceService | undefined,
): boolean {
  const path = documentService?.getActiveDocument()?.location?.canonicalPath;
  if (!path || !workspaceService) {
    return false;
  }
  return workspaceService
    .getSession()
    .roots.some((root) => isPathWithinRoot(root.canonicalPath, path));
}

/**
 * Sync pane toggle enablement (W4): disable when that pane is the sole visible one.
 * Presets stay enabled whenever a document is active.
 */
function syncPaneCommandEnablement(
  registry: CommandRegistry,
  active: { readonly editorVisible: boolean; readonly previewVisible: boolean } | null,
  noActive: string,
  lastPane: string,
): void {
  if (!active) {
    registry.setDisabled(COMMAND_IDS.VIEW_TOGGLE_EDITOR, noActive);
    registry.setDisabled(COMMAND_IDS.VIEW_TOGGLE_PREVIEW, noActive);
    for (const id of VIEW_PANE_PRESET_IDS) {
      registry.setDisabled(id, noActive);
    }
    return;
  }

  for (const id of VIEW_PANE_PRESET_IDS) {
    registry.setEnabled(id, true);
  }

  if (active.editorVisible && !active.previewVisible) {
    registry.setDisabled(COMMAND_IDS.VIEW_TOGGLE_EDITOR, lastPane);
  } else {
    registry.setEnabled(COMMAND_IDS.VIEW_TOGGLE_EDITOR, true);
  }

  if (active.previewVisible && !active.editorVisible) {
    registry.setDisabled(COMMAND_IDS.VIEW_TOGGLE_PREVIEW, lastPane);
  } else {
    registry.setEnabled(COMMAND_IDS.VIEW_TOGGLE_PREVIEW, true);
  }
}

function disableMarkdownOnlyCommands(
  registry: CommandRegistry,
  disabledReason: string,
): void {
  registry.setDisabled(COMMAND_IDS.FILE_EXPORT_HTML, disabledReason);
  registry.setDisabled(COMMAND_IDS.FILE_PRINT, disabledReason);
  for (const id of FORMAT_IDS) {
    registry.setDisabled(id, disabledReason);
  }
}

function syncHistoryCommandEnablement(
  registry: CommandRegistry,
  active: DocumentSession | null,
): void {
  const noActive = reason("commands.reasons.noActiveDocument");
  const conflicted = reason("commands.reasons.conflict");
  const readOnly = reason("commands.reasons.readOnly");
  const editorFocusRequired = reason("commands.reasons.editorFocusRequired");
  const nothingToUndo = reason("commands.reasons.nothingToUndo");
  const nothingToRedo = reason("commands.reasons.nothingToRedo");

  if (!active) {
    registry.setDisabled(COMMAND_IDS.EDIT_UNDO, noActive);
    registry.setDisabled(COMMAND_IDS.EDIT_REDO, noActive);
    return;
  }
  if (isDocumentInConflict(active)) {
    registry.setDisabled(COMMAND_IDS.EDIT_UNDO, conflicted);
    registry.setDisabled(COMMAND_IDS.EDIT_REDO, conflicted);
    return;
  }
  if (active.isReadOnly) {
    registry.setDisabled(COMMAND_IDS.EDIT_UNDO, readOnly);
    registry.setDisabled(COMMAND_IDS.EDIT_REDO, readOnly);
    return;
  }

  const view = getActiveEditorView();
  if (!view) {
    registry.setDisabled(COMMAND_IDS.EDIT_UNDO, editorFocusRequired);
    registry.setDisabled(COMMAND_IDS.EDIT_REDO, editorFocusRequired);
    return;
  }

  if (undoDepth(view.state) > 0) {
    registry.setEnabled(COMMAND_IDS.EDIT_UNDO, true);
  } else {
    registry.setDisabled(COMMAND_IDS.EDIT_UNDO, nothingToUndo);
  }
  if (redoDepth(view.state) > 0) {
    registry.setEnabled(COMMAND_IDS.EDIT_REDO, true);
  } else {
    registry.setDisabled(COMMAND_IDS.EDIT_REDO, nothingToRedo);
  }
}

/**
 * Central enablement sync for document- and navigation-dependent commands.
 * Prefer calling from one bootstrap/AppProviders site — do not scatter ad-hoc sets.
 */
export function syncCommandEnablement(options: SyncCommandEnablementOptions): void {
  const { registry, documentService, navigationHistory, workspaceService } = options;
  const tabs = options.closedTabs ?? closedTabStack;

  // Cut/copy/paste stay stub-disabled until a clipboard bridge exists.
  const editorFocusRequired = reason("commands.reasons.editorFocusRequired");
  for (const id of EDIT_CLIPBOARD_IDS) {
    registry.setDisabled(id, editorFocusRequired);
  }

  syncHistoryCommandEnablement(registry, documentService?.getActiveDocument() ?? null);

  if (documentService) {
    const active = documentService.getActiveDocument();
    const noActive = reason("commands.reasons.noActiveDocument");
    const conflicted = reason("commands.reasons.conflict");
    const readOnly = reason("commands.reasons.readOnly");
    const nothingToSave = reason("commands.reasons.nothingToSave");
    const lastPane = reason("commands.reasons.lastPaneRequired");
    const notAvailableYet = reason("commands.reasons.notAvailableYet");

    // Unsaved source chrome is gated on editorVisible; Find also supports preview.
    const editorNotVisible = reason("commands.reasons.editorNotVisible");

    const editorVisible = active !== null && active.editorVisible;
    const isSvg = active !== null && isSvgDocumentRef(active);

    if (!active) {
      registry.setDisabled(COMMAND_IDS.FILE_SAVE, noActive);
      registry.setDisabled(COMMAND_IDS.FILE_SAVE_AS, noActive);
      registry.setDisabled(COMMAND_IDS.FILE_EXPORT_HTML, noActive);
      registry.setDisabled(COMMAND_IDS.FILE_PRINT, noActive);
      registry.setDisabled(COMMAND_IDS.FILE_CLOSE, noActive);
      registry.setDisabled(COMMAND_IDS.EDIT_FIND, noActive);
      registry.setDisabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT, noActive);
      for (const id of FORMAT_IDS) {
        registry.setDisabled(id, noActive);
      }
      syncPaneCommandEnablement(registry, null, noActive, lastPane);
    } else if (isDocumentInConflict(active)) {
      // D6: conflict disables save/save-as/format only — not pane commands.
      registry.setDisabled(COMMAND_IDS.FILE_SAVE, conflicted);
      registry.setDisabled(COMMAND_IDS.FILE_SAVE_AS, conflicted);
      registry.setEnabled(COMMAND_IDS.FILE_CLOSE, true);
      registry.setDisabled(COMMAND_IDS.EDIT_FIND, conflicted);
      if (editorVisible) {
        registry.setEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT, true);
      } else {
        registry.setDisabled(
          COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
          editorNotVisible,
        );
      }
      if (isSvg) {
        disableMarkdownOnlyCommands(registry, notAvailableYet);
      } else {
        registry.setEnabled(COMMAND_IDS.FILE_EXPORT_HTML, true);
        registry.setEnabled(COMMAND_IDS.FILE_PRINT, true);
        for (const id of FORMAT_IDS) {
          registry.setDisabled(id, conflicted);
        }
      }
      syncPaneCommandEnablement(registry, active, noActive, lastPane);
    } else if (active.isReadOnly) {
      registry.setDisabled(COMMAND_IDS.FILE_SAVE, readOnly);
      registry.setEnabled(COMMAND_IDS.FILE_SAVE_AS, true);
      registry.setEnabled(COMMAND_IDS.FILE_CLOSE, true);
      registry.setEnabled(COMMAND_IDS.EDIT_FIND, true);
      if (editorVisible) {
        registry.setEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT, true);
      } else {
        registry.setDisabled(
          COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
          editorNotVisible,
        );
      }
      if (isSvg) {
        disableMarkdownOnlyCommands(registry, notAvailableYet);
      } else {
        registry.setEnabled(COMMAND_IDS.FILE_EXPORT_HTML, true);
        registry.setEnabled(COMMAND_IDS.FILE_PRINT, true);
        for (const id of FORMAT_IDS) {
          registry.setDisabled(id, readOnly);
        }
      }
      syncPaneCommandEnablement(registry, active, noActive, lastPane);
    } else {
      // Save: savable (dirty optional) — D5.
      registry.setEnabled(COMMAND_IDS.FILE_SAVE, true);
      registry.setEnabled(COMMAND_IDS.FILE_SAVE_AS, true);
      registry.setEnabled(COMMAND_IDS.FILE_CLOSE, true);
      registry.setEnabled(COMMAND_IDS.EDIT_FIND, true);
      if (editorVisible) {
        registry.setEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT, true);
      } else {
        registry.setDisabled(
          COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
          editorNotVisible,
        );
      }
      if (isSvg) {
        disableMarkdownOnlyCommands(registry, notAvailableYet);
      } else {
        registry.setEnabled(COMMAND_IDS.FILE_EXPORT_HTML, true);
        registry.setEnabled(COMMAND_IDS.FILE_PRINT, true);
        for (const id of FORMAT_IDS) {
          if (editorVisible || !isPreviewEditingLimited(active.text))
            registry.setEnabled(id, true);
          else
            registry.setDisabled(id, reason("commands.reasons.formatEditorNotVisible"));
        }
      }
      syncPaneCommandEnablement(registry, active, noActive, lastPane);
    }

    // Save All: dirty-gated (≥1 dirty non-conflicted).
    if (hasDirtySavable(documentService)) {
      registry.setEnabled(COMMAND_IDS.FILE_SAVE_ALL, true);
    } else {
      registry.setDisabled(COMMAND_IDS.FILE_SAVE_ALL, nothingToSave);
    }
  }

  const pathInWorkspace = activePathInWorkspace(documentService, workspaceService);
  const noPathInWorkspace = reason("commands.reasons.noPathInWorkspace");
  if (pathInWorkspace) {
    registry.setEnabled(COMMAND_IDS.FILE_REVEAL_IN_OS, true);
    registry.setEnabled(COMMAND_IDS.WORK_REVEAL_IN_TREE, true);
  } else {
    registry.setDisabled(COMMAND_IDS.FILE_REVEAL_IN_OS, noPathInWorkspace);
    registry.setDisabled(COMMAND_IDS.WORK_REVEAL_IN_TREE, noPathInWorkspace);
  }

  if (tabs.isEmpty()) {
    registry.setDisabled(
      COMMAND_IDS.FILE_REOPEN_CLOSED_TAB,
      reason("commands.reasons.nothingToReopen"),
    );
  } else {
    registry.setEnabled(COMMAND_IDS.FILE_REOPEN_CLOSED_TAB, true);
  }

  if (isTauri()) {
    registry.setEnabled(COMMAND_IDS.WINDOW_MINIMIZE, true);
    registry.setEnabled(COMMAND_IDS.WINDOW_ZOOM, true);
    registry.setEnabled(COMMAND_IDS.HELP_ABOUT, true);
  } else {
    // Apply after dirty/active gating so desktop-shell reason wins on web.
    // FILE_OPEN stays enabled (browser picker). Save* / Open Folder re-enabled by WF-04.
    const desktop = reason("commands.reasons.desktopShellRequired");
    registry.setDisabled(COMMAND_IDS.WINDOW_MINIMIZE, desktop);
    registry.setDisabled(COMMAND_IDS.WINDOW_ZOOM, desktop);
    registry.setDisabled(COMMAND_IDS.HELP_ABOUT, desktop);
  }

  if (navigationHistory) {
    const nothingBack = reason("commands.reasons.nothingBack");
    const nothingForward = reason("commands.reasons.nothingForward");
    if (navigationHistory.canGoBack()) {
      registry.setEnabled(COMMAND_IDS.NAVIGATE_BACK, true);
    } else {
      registry.setDisabled(COMMAND_IDS.NAVIGATE_BACK, nothingBack);
    }
    if (navigationHistory.canGoForward()) {
      registry.setEnabled(COMMAND_IDS.NAVIGATE_FORWARD, true);
    } else {
      registry.setDisabled(COMMAND_IDS.NAVIGATE_FORWARD, nothingForward);
    }
  }
}

export function wireCommandEnablementSync(
  options: SyncCommandEnablementOptions,
): () => void {
  setCommandEnablementRefresh(() => {
    syncCommandEnablement(options);
  });
  syncCommandEnablement(options);
  const unsubs: Array<() => void> = [];
  const tabs = options.closedTabs ?? closedTabStack;
  const onLanguageChanged = () => {
    options.registry.refreshTranslations();
    syncCommandEnablement(options);
  };
  i18n.on("languageChanged", onLanguageChanged);
  unsubs.push(() => {
    i18n.off("languageChanged", onLanguageChanged);
  });

  if (options.documentService) {
    unsubs.push(
      options.documentService.subscribe(() => {
        syncCommandEnablement(options);
      }),
    );
  }
  if (options.navigationHistory) {
    unsubs.push(
      options.navigationHistory.subscribe(() => {
        syncCommandEnablement(options);
      }),
    );
  }
  if (options.workspaceService) {
    unsubs.push(
      options.workspaceService.subscribe(() => {
        syncCommandEnablement(options);
      }),
    );
  }
  unsubs.push(
    tabs.subscribe(() => {
      syncCommandEnablement(options);
    }),
  );

  return () => {
    setCommandEnablementRefresh(null);
    for (const unsub of unsubs) {
      unsub();
    }
  };
}
