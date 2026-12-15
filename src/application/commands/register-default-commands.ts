import type { TranslationKey } from "../../infrastructure/localization/keys";
import { COMMAND_IDS, type CommandId } from "./command-ids";
import {
  CommandRegistry,
  getCommandRegistry,
  type CommandCategory,
  type CommandHandler,
} from "./command-registry";
import type { AppTheme } from "../../domain/settings/app-settings-v1";
import type { DocumentService } from "../documents/document-service";
import type { NavigationHistoryService } from "../navigation/navigation-history-service";
import type { WorkspaceService } from "../workspace/workspace-service";
import type { EditorToggleKey } from "../settings/editor-preferences";
import { closeCoordinator } from "../documents/close-coordinator";
import { closedTabStack } from "../documents/closed-tab-stack";
import { isDocumentInConflict } from "../../domain/document/lifecycle";
import type { FormattingAction } from "../../domain/editor/formatting";
import { i18n } from "../../infrastructure/localization/init-i18n";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import { requestSearchPanelFocus } from "../shell/search-panel-focus";
import { requestQuickOpenFocus } from "../shell/quick-open-focus";
import { requestSidebarToggle } from "../shell/sidebar-toggle";
import { requestSettingsFocus } from "../shell/settings-focus";
import { requestRevealInTree } from "../shell/reveal-in-tree";
import { requestCommandPaletteFocus } from "./command-palette-focus";
import { requestHelpDocumentationFocus } from "../help/help-focus";
import { requestOnboardingFocus } from "../help/onboarding-focus";
import { requestAboutFocus } from "../about/about-focus";
import { requestEditorFindFocus } from "../editor/editor-find-focus";
import {
  applyFormatViaActiveEditor,
  applyRedoViaActiveEditor,
  applyUndoViaActiveEditor,
} from "../editor/editor-format-bridge";
import { toggleUnsavedHighlightEnabled } from "../editor/unsaved-highlight-ui-store";
import { requestHtmlExportFocus } from "../export/html-export-focus";
import { requestPrintViewFocus } from "../print/print-view-focus";
import { notifyInvokeError } from "../notifications/notify-invoke-error";
import { revealInFileManager } from "../../infrastructure/tauri/reveal-adapter";
import { wireCommandEnablementSync } from "./sync-command-enablement";

interface RegisterCommandsOptions {
  readonly onUnavailable: (message: string) => void;
  readonly onThemeChange?: (theme: AppTheme) => Promise<void>;
  readonly onTogglePreviewLineNumbers?: () => Promise<void>;
  readonly onToggleEditorPreference?: (key: EditorToggleKey) => Promise<void>;
  readonly documentService?: DocumentService;
  readonly navigationHistory?: NavigationHistoryService;
  readonly workspaceService?: WorkspaceService;
}

let enablementSyncCleanup: (() => void) | null = null;

function t(key: string): string {
  return i18n.t(key as "commands.fileNew");
}

function reason(key: string): string {
  return i18n.t(key as "commands.reasons.notAvailableYet");
}

interface CommandSpec {
  readonly id: CommandId;
  readonly labelKey: TranslationKey;
  readonly category: CommandCategory;
  readonly shortcuts: readonly string[];
  readonly enabled?: boolean;
  readonly disabledReasonKey?: TranslationKey;
  readonly handler?: CommandHandler;
}

function registerSpec(registry: CommandRegistry, spec: CommandSpec): void {
  registry.register({
    id: spec.id,
    labelKey: spec.labelKey,
    disabledReasonKey: spec.disabledReasonKey,
    label: t(spec.labelKey),
    category: spec.category,
    shortcuts: spec.shortcuts,
    enabled: spec.enabled ?? true,
    disabledReason:
      spec.enabled === false && spec.disabledReasonKey
        ? reason(spec.disabledReasonKey)
        : undefined,
    handler: spec.handler,
  });
}

function applyFormatAction(service: DocumentService, action: FormattingAction): void {
  const active = service.getActiveDocument();
  if (!active || active.isReadOnly || isDocumentInConflict(active)) {
    return;
  }
  // Locked: CM main selection + single dispatch; store sync via updateListener → onChange.
  // No view → no-op (never whole-document rewrite).
  applyFormatViaActiveEditor(action);
}

function applyHistoryAction(service: DocumentService, apply: () => boolean): void {
  const active = service.getActiveDocument();
  if (!active || active.isReadOnly || isDocumentInConflict(active)) {
    return;
  }
  apply();
}

export function registerDefaultCommands(
  options: RegisterCommandsOptions,
): CommandRegistry {
  const registry = getCommandRegistry();
  registry.setUnavailableHandler(options.onUnavailable);
  const service = options.documentService;
  const navigationHistory = options.navigationHistory;
  const workspaceService = options.workspaceService;

  enablementSyncCleanup?.();
  enablementSyncCleanup = null;

  const notYet = "commands.reasons.notAvailableYet";

  // --- File ---
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_NEW,
    labelKey: "commands.fileNew",
    category: "file",
    shortcuts: ["Mod+N"],
    enabled: Boolean(service),
    disabledReasonKey: notYet,
    handler: service ? () => service.createUntitled() : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_OPEN,
    labelKey: "commands.fileOpen",
    category: "file",
    shortcuts: ["Mod+O"],
    enabled: Boolean(service),
    disabledReasonKey: notYet,
    handler: service
      ? async () => {
          await service.openDialog();
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_OPEN_FOLDER,
    labelKey: "commands.fileOpenFolder",
    category: "file",
    shortcuts: ["Mod+Shift+O"],
    enabled: Boolean(workspaceService),
    disabledReasonKey: notYet,
    handler: workspaceService
      ? async () => {
          await workspaceService.addRootFromDialog();
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_SAVE,
    labelKey: "commands.fileSave",
    category: "file",
    shortcuts: ["Mod+S"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? async () => {
          const active = service.getActiveDocument();
          if (!active) {
            return;
          }
          await service.saveDocument(active.id);
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_SAVE_AS,
    labelKey: "commands.fileSaveAs",
    category: "file",
    shortcuts: ["Mod+Shift+S"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? async () => {
          const active = service.getActiveDocument();
          if (!active) {
            return;
          }
          await service.saveDocumentAs(active.id);
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_SAVE_ALL,
    labelKey: "commands.fileSaveAll",
    category: "file",
    shortcuts: ["Mod+Alt+S"],
    enabled: false,
    disabledReasonKey: "commands.reasons.nothingToSave",
    handler: service
      ? async () => {
          const result = await service.saveAll();
          if (result.skippedConflicts > 0) {
            options.onUnavailable(
              i18n.t("commands.saveAllSkippedConflicts", {
                count: result.skippedConflicts,
              }),
            );
          }
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_EXPORT_HTML,
    labelKey: "commands.fileExportHtml",
    category: "file",
    shortcuts: [],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: () => {
      requestHtmlExportFocus();
    },
  });
  // Mod+Alt+P — Mod+P stays Quick Open and Mod+Shift+P stays the palette (D6).
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_PRINT,
    labelKey: "commands.filePrint",
    category: "file",
    shortcuts: ["Mod+Alt+P"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: () => {
      requestPrintViewFocus();
    },
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_CLOSE,
    labelKey: "commands.fileClose",
    category: "file",
    shortcuts: ["Mod+W"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? () => {
          const active = service.getActiveDocument();
          if (active) {
            void closeCoordinator.requestCloseTab(service, active.id, {
              title: i18n.t("shell.closePrompt.title"),
              unsavedMessage: i18n.t("shell.closePrompt.unsaved"),
              conflictMessage: i18n.t("shell.closePrompt.conflict"),
            });
          }
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_REOPEN_CLOSED_TAB,
    labelKey: "commands.fileReopenClosedTab",
    category: "file",
    shortcuts: ["Mod+Shift+T"],
    enabled: !closedTabStack.isEmpty(),
    disabledReasonKey: "commands.reasons.nothingToReopen",
    handler: service
      ? async () => {
          const path = closedTabStack.peek();
          if (!path) {
            return;
          }
          const opened = await service.openPath(path);
          if (!opened) {
            options.onUnavailable(i18n.t("commands.reopenClosedTabMissing"));
            return;
          }
          // Pop only after a successful open so failures keep the path retriable.
          closedTabStack.pop();
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.FILE_REVEAL_IN_OS,
    labelKey: "commands.fileRevealInOs",
    category: "file",
    shortcuts: [],
    enabled: false,
    disabledReasonKey: "commands.reasons.noPathInWorkspace",
    handler: service
      ? async () => {
          const active = service.getActiveDocument();
          const path = active?.location?.canonicalPath;
          if (!path) {
            return;
          }
          try {
            await revealInFileManager(path);
          } catch (error) {
            notifyInvokeError(error, (key) => i18n.t(key as "errors.fileNotFound"));
          }
        }
      : undefined,
  });

  // --- Edit (clipboard stub-disabled; undo/redo via CM history bridge) ---
  const editorFocusRequired = "commands.reasons.editorFocusRequired";
  registerSpec(registry, {
    id: COMMAND_IDS.EDIT_UNDO,
    labelKey: "commands.editUndo",
    category: "edit",
    shortcuts: ["Mod+Z"],
    enabled: false,
    disabledReasonKey: editorFocusRequired,
    handler: service
      ? () => {
          applyHistoryAction(service, applyUndoViaActiveEditor);
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.EDIT_REDO,
    labelKey: "commands.editRedo",
    category: "edit",
    shortcuts: ["Mod+Shift+Z"],
    enabled: false,
    disabledReasonKey: editorFocusRequired,
    handler: service
      ? () => {
          applyHistoryAction(service, applyRedoViaActiveEditor);
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.EDIT_CUT,
    labelKey: "commands.editCut",
    category: "edit",
    shortcuts: ["Mod+X"],
    enabled: false,
    disabledReasonKey: editorFocusRequired,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.EDIT_COPY,
    labelKey: "commands.editCopy",
    category: "edit",
    shortcuts: ["Mod+C"],
    enabled: false,
    disabledReasonKey: editorFocusRequired,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.EDIT_PASTE,
    labelKey: "commands.editPaste",
    category: "edit",
    shortcuts: ["Mod+V"],
    enabled: false,
    disabledReasonKey: editorFocusRequired,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.EDIT_FIND,
    labelKey: "commands.editFind",
    category: "edit",
    shortcuts: ["Mod+F"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: () => {
      requestEditorFindFocus();
    },
  });

  // --- Search ---
  registerSpec(registry, {
    id: COMMAND_IDS.SEARCH_WORKSPACE,
    labelKey: "commands.searchWorkspace",
    category: "search",
    shortcuts: ["Mod+Shift+F"],
    enabled: true,
    handler: () => {
      requestSearchPanelFocus();
    },
  });
  registerSpec(registry, {
    id: COMMAND_IDS.QUICK_OPEN,
    labelKey: "commands.quickOpen",
    category: "search",
    shortcuts: ["Mod+P"],
    enabled: true,
    handler: () => {
      requestQuickOpenFocus();
    },
  });

  // --- View ---
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_TOGGLE_SIDEBAR,
    labelKey: "commands.viewToggleSidebar",
    category: "view",
    shortcuts: ["Mod+Alt+B"],
    enabled: true,
    handler: () => {
      requestSidebarToggle();
    },
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_SETTINGS,
    labelKey: "commands.viewSettings",
    category: "view",
    shortcuts: ["Mod+,"],
    enabled: true,
    handler: () => {
      requestSettingsFocus();
    },
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_TOGGLE_EDITOR,
    labelKey: "commands.viewToggleEditor",
    category: "view",
    shortcuts: [],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? () => {
          const active = service.getActiveDocument();
          if (!active) {
            return;
          }
          service.toggleEditorPane(active.id);
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_TOGGLE_PREVIEW,
    labelKey: "commands.viewTogglePreview",
    category: "view",
    shortcuts: [],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? () => {
          const active = service.getActiveDocument();
          if (!active) {
            return;
          }
          service.togglePreviewPane(active.id);
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
    labelKey: "commands.viewToggleUnsavedHighlight",
    category: "view",
    shortcuts: [],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: () => {
      toggleUnsavedHighlightEnabled();
    },
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_PANES_PREVIEW_ONLY,
    labelKey: "commands.viewPanesPreviewOnly",
    category: "view",
    shortcuts: ["Mod+1"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? () => {
          const active = service.getActiveDocument();
          if (active) {
            service.setPaneVisibility(active.id, {
              editorVisible: false,
              previewVisible: true,
            });
          }
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_PANES_BOTH,
    labelKey: "commands.viewPanesBoth",
    category: "view",
    shortcuts: ["Mod+2"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? () => {
          const active = service.getActiveDocument();
          if (active) {
            service.setPaneVisibility(active.id, {
              editorVisible: true,
              previewVisible: true,
            });
          }
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_PANES_EDITOR_ONLY,
    labelKey: "commands.viewPanesEditorOnly",
    category: "view",
    shortcuts: ["Mod+3"],
    enabled: false,
    disabledReasonKey: "commands.reasons.noActiveDocument",
    handler: service
      ? () => {
          const active = service.getActiveDocument();
          if (active) {
            service.setPaneVisibility(active.id, {
              editorVisible: true,
              previewVisible: false,
            });
          }
        }
      : undefined,
  });

  const themeEnabled = Boolean(options.onThemeChange);
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_THEME_LIGHT,
    labelKey: "commands.viewThemeLight",
    category: "view",
    shortcuts: [],
    enabled: themeEnabled,
    disabledReasonKey: notYet,
    handler: options.onThemeChange
      ? async () => {
          await options.onThemeChange?.("light");
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_THEME_DARK,
    labelKey: "commands.viewThemeDark",
    category: "view",
    shortcuts: [],
    enabled: themeEnabled,
    disabledReasonKey: notYet,
    handler: options.onThemeChange
      ? async () => {
          await options.onThemeChange?.("dark");
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.VIEW_THEME_SYSTEM,
    labelKey: "commands.viewThemeSystem",
    category: "view",
    shortcuts: [],
    enabled: themeEnabled,
    disabledReasonKey: notYet,
    handler: options.onThemeChange
      ? async () => {
          await options.onThemeChange?.("system");
        }
      : undefined,
  });

  registerSpec(registry, {
    id: COMMAND_IDS.PREVIEW_TOGGLE_LINE_NUMBERS,
    labelKey: "commands.previewToggleLineNumbers",
    category: "view",
    shortcuts: [],
    enabled: Boolean(options.onTogglePreviewLineNumbers),
    disabledReasonKey: notYet,
    handler: options.onTogglePreviewLineNumbers,
  });

  const editorToggleEnabled = Boolean(options.onToggleEditorPreference);
  registerSpec(registry, {
    id: COMMAND_IDS.EDITOR_TOGGLE_LINE_WRAP,
    labelKey: "commands.editorToggleLineWrap",
    category: "edit",
    shortcuts: [],
    enabled: editorToggleEnabled,
    disabledReasonKey: notYet,
    handler: options.onToggleEditorPreference
      ? async () => {
          await options.onToggleEditorPreference?.("lineWrapping");
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.EDITOR_TOGGLE_LINE_NUMBERS,
    labelKey: "commands.editorToggleLineNumbers",
    category: "edit",
    shortcuts: [],
    enabled: editorToggleEnabled,
    disabledReasonKey: notYet,
    handler: options.onToggleEditorPreference
      ? async () => {
          await options.onToggleEditorPreference?.("lineNumbers");
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.EDITOR_TOGGLE_ACTIVE_LINE_HIGHLIGHT,
    labelKey: "commands.editorToggleActiveLineHighlight",
    category: "edit",
    shortcuts: [],
    enabled: editorToggleEnabled,
    disabledReasonKey: notYet,
    handler: options.onToggleEditorPreference
      ? async () => {
          await options.onToggleEditorPreference?.("highlightActiveLine");
        }
      : undefined,
  });

  // --- Navigate ---
  registerSpec(registry, {
    id: COMMAND_IDS.NAVIGATE_BACK,
    labelKey: "commands.navigateBack",
    category: "navigate",
    shortcuts: ["Mod+["],
    enabled: false,
    disabledReasonKey: "commands.reasons.nothingBack",
    handler: navigationHistory
      ? async () => {
          await navigationHistory.back();
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.NAVIGATE_FORWARD,
    labelKey: "commands.navigateForward",
    category: "navigate",
    shortcuts: ["Mod+]"],
    enabled: false,
    disabledReasonKey: "commands.reasons.nothingForward",
    handler: navigationHistory
      ? async () => {
          await navigationHistory.forward();
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.WORK_REVEAL_IN_TREE,
    labelKey: "commands.workRevealInTree",
    category: "navigate",
    shortcuts: [],
    enabled: false,
    disabledReasonKey: "commands.reasons.noPathInWorkspace",
    handler: () => {
      const path = service?.getActiveDocument()?.location?.canonicalPath ?? null;
      requestRevealInTree(path);
    },
  });

  // --- Format (FR-EDIT-004) ---
  // Shortcut policy: unique primaries only; collisions → palette-only (`shortcuts: []`).
  // Bold and Italic retain Shift aliases. Headings use Mod+Alt+N
  // to avoid Mod+1..3 view-mode chords. Native Format menu deferred (FMT-05).
  const formatSpecs: Array<{
    id: CommandId;
    labelKey: TranslationKey;
    action: FormattingAction;
    shortcuts: readonly string[];
  }> = [
    {
      id: COMMAND_IDS.FORMAT_BOLD,
      labelKey: "commands.formatBold",
      action: "bold",
      shortcuts: ["Mod+B", "Mod+Shift+B"],
    },
    {
      id: COMMAND_IDS.FORMAT_ITALIC,
      labelKey: "commands.formatItalic",
      action: "italic",
      shortcuts: ["Mod+I", "Mod+Shift+I"],
    },
    {
      id: COMMAND_IDS.FORMAT_STRIKETHROUGH,
      labelKey: "commands.formatStrikethrough",
      action: "strikethrough",
      shortcuts: ["Mod+Shift+X"],
    },
    {
      id: COMMAND_IDS.FORMAT_INLINE_CODE,
      labelKey: "commands.formatInlineCode",
      action: "inlineCode",
      shortcuts: ["Mod+E"],
    },
    {
      id: COMMAND_IDS.FORMAT_FENCED_CODE,
      labelKey: "commands.formatFencedCode",
      action: "fencedCode",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_LINK,
      labelKey: "commands.formatLink",
      action: "link",
      shortcuts: ["Mod+K"],
    },
    {
      id: COMMAND_IDS.FORMAT_IMAGE,
      labelKey: "commands.formatImage",
      action: "image",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_BLOCKQUOTE,
      labelKey: "commands.formatBlockquote",
      action: "blockquote",
      shortcuts: ["Mod+Shift+."],
    },
    {
      id: COMMAND_IDS.FORMAT_ORDERED_LIST,
      labelKey: "commands.formatOrderedList",
      action: "orderedList",
      shortcuts: ["Mod+Shift+7"],
    },
    {
      id: COMMAND_IDS.FORMAT_UNORDERED_LIST,
      labelKey: "commands.formatUnorderedList",
      action: "unorderedList",
      shortcuts: ["Mod+Shift+8"],
    },
    {
      id: COMMAND_IDS.FORMAT_TASK_LIST,
      labelKey: "commands.formatTaskList",
      action: "taskList",
      shortcuts: ["Mod+Shift+9"],
    },
    {
      id: COMMAND_IDS.FORMAT_HEADING1,
      labelKey: "commands.formatHeading1",
      action: "heading1",
      shortcuts: ["Mod+Alt+1"],
    },
    {
      id: COMMAND_IDS.FORMAT_HEADING2,
      labelKey: "commands.formatHeading2",
      action: "heading2",
      shortcuts: ["Mod+Alt+2"],
    },
    {
      id: COMMAND_IDS.FORMAT_HEADING3,
      labelKey: "commands.formatHeading3",
      action: "heading3",
      shortcuts: ["Mod+Alt+3"],
    },
    {
      id: COMMAND_IDS.FORMAT_HORIZONTAL_RULE,
      labelKey: "commands.formatHorizontalRule",
      action: "horizontalRule",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_TABLE,
      labelKey: "commands.formatTable",
      action: "table",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_INLINE_MATH,
      labelKey: "commands.formatInlineMath",
      action: "inlineMath",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_DISPLAY_MATH,
      labelKey: "commands.formatDisplayMath",
      action: "displayMath",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_MERMAID_FENCE,
      labelKey: "commands.formatMermaidFence",
      action: "mermaidFence",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_FOOTNOTE,
      labelKey: "commands.formatFootnote",
      action: "footnote",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_HTML_DETAILS,
      labelKey: "commands.formatHtmlDetails",
      action: "htmlDetails",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_SUPERSCRIPT,
      labelKey: "commands.formatSuperscript",
      action: "superscript",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_SUBSCRIPT,
      labelKey: "commands.formatSubscript",
      action: "subscript",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_ALERT_NOTE,
      labelKey: "commands.formatAlertNote",
      action: "alertNote",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_ALERT_TIP,
      labelKey: "commands.formatAlertTip",
      action: "alertTip",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_ALERT_IMPORTANT,
      labelKey: "commands.formatAlertImportant",
      action: "alertImportant",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_ALERT_WARNING,
      labelKey: "commands.formatAlertWarning",
      action: "alertWarning",
      shortcuts: [],
    },
    {
      id: COMMAND_IDS.FORMAT_ALERT_CAUTION,
      labelKey: "commands.formatAlertCaution",
      action: "alertCaution",
      shortcuts: [],
    },
  ];

  for (const spec of formatSpecs) {
    registerSpec(registry, {
      id: spec.id,
      labelKey: spec.labelKey,
      category: "format",
      shortcuts: spec.shortcuts,
      enabled: false,
      disabledReasonKey: "commands.reasons.noActiveDocument",
      handler: service
        ? () => {
            applyFormatAction(service, spec.action);
          }
        : undefined,
    });
  }

  // --- Window (palette mirrors Predefined Window actions) ---
  const desktopShellRequired = "commands.reasons.desktopShellRequired";
  registerSpec(registry, {
    id: COMMAND_IDS.WINDOW_MINIMIZE,
    labelKey: "commands.windowMinimize",
    category: "window",
    shortcuts: [],
    enabled: isTauri(),
    disabledReasonKey: desktopShellRequired,
    handler: isTauri()
      ? async () => {
          const { getCurrentWindow } = await import("@tauri-apps/api/window");
          await getCurrentWindow().minimize();
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.WINDOW_ZOOM,
    labelKey: "commands.windowZoom",
    category: "window",
    shortcuts: [],
    enabled: isTauri(),
    disabledReasonKey: desktopShellRequired,
    handler: isTauri()
      ? async () => {
          const { getCurrentWindow } = await import("@tauri-apps/api/window");
          await getCurrentWindow().toggleMaximize();
        }
      : undefined,
  });

  // --- Help ---
  registerSpec(registry, {
    id: COMMAND_IDS.HELP_ABOUT,
    labelKey: "commands.helpAbout",
    category: "help",
    shortcuts: [],
    enabled: isTauri(),
    disabledReasonKey: desktopShellRequired,
    handler: isTauri()
      ? () => {
          requestAboutFocus();
        }
      : undefined,
  });
  registerSpec(registry, {
    id: COMMAND_IDS.HELP_DOCUMENTATION,
    labelKey: "commands.helpDocumentation",
    category: "help",
    shortcuts: [],
    enabled: true,
    handler: () => {
      requestHelpDocumentationFocus();
    },
  });
  registerSpec(registry, {
    id: COMMAND_IDS.HELP_GETTING_STARTED,
    labelKey: "commands.helpGettingStarted",
    category: "help",
    shortcuts: [],
    enabled: true,
    handler: () => {
      requestOnboardingFocus();
    },
  });

  // --- App ---
  registerSpec(registry, {
    id: COMMAND_IDS.COMMAND_PALETTE,
    labelKey: "commands.commandPalette",
    category: "app",
    shortcuts: ["Mod+Shift+P"],
    enabled: true,
    handler: () => {
      requestCommandPaletteFocus();
    },
  });

  enablementSyncCleanup = wireCommandEnablementSync({
    registry,
    documentService: service,
    navigationHistory,
    workspaceService,
  });

  return registry;
}
