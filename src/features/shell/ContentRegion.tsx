import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { EditorView as CMEditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { useTranslation } from "react-i18next";
import { FilePlus, FolderOpen, FileText } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import { getCommandRegistry } from "../../application/commands/command-registry";
import { getActiveDocument } from "../../domain/document/document-collection";
import {
  getConflictComparison,
  isDocumentInConflict,
  isDocumentMissing,
} from "../../domain/document/lifecycle";
import { LARGE_FILE_CHAR_THRESHOLD } from "../../domain/diagnostics/link-diagnostics";
import { isLargeFileDocument } from "../../domain/editor/status-fields";
import { countCharacters, countWords } from "../../domain/editor/formatting";
import {
  isOpenableTextDocumentName,
  isSvgDocumentRef,
} from "../../domain/document/svg-filename";
import { paneVisibilityStatusKind } from "../../domain/document/pane-visibility";
import {
  closeCoordinator,
  useDocumentStore,
} from "../../application/documents/document-store";
import type { ClosePromptChoice } from "../../application/documents/close-coordinator";
import { completeClosePromptChoice } from "../../application/documents/complete-close-prompt-choice";
import { navigationHistoryService } from "../../application/navigation/navigation-history-store";
import {
  OUTLINE_NAVIGATE_EVENT,
  type OutlineNavigateDetail,
} from "../../application/shell/outline-navigation";
import { useAppContext } from "../../app/providers/AppProviders";
import { notifyInvokeError } from "../../application/notifications/notify-invoke-error";
import {
  clearActiveEditorView,
  setActiveEditorView,
} from "../../application/editor/editor-format-bridge";
import { useUnsavedHighlightEnabled } from "../../application/editor/unsaved-highlight-ui-store";
import { EDITOR_FIND_FOCUS_EVENT } from "../../application/editor/editor-find-focus";
import { PreviewFindBar } from "../search/PreviewFindBar";
import { MarkdownEditor } from "../editor/MarkdownEditor";
import { PreviewPane } from "../preview/PreviewPane";
import { SvgDocumentPreview } from "../preview/components/SvgDocumentPreview";
import { ConflictPanel } from "../conflict/ConflictPanel";
import { SplitPane } from "./SplitPane";
import { ClosePromptDialog } from "./ClosePromptDialog";
import { ConflictBanner } from "./ConflictBanner";
import { ExternalReloadBanner } from "./ExternalReloadBanner";
import { MissingDocumentBanner } from "./MissingDocumentBanner";
import { RecoveryProtectionBanner } from "./RecoveryProtectionBanner";
import { RecoveryStartupScreen } from "../recovery/RecoveryStartupScreen";
import {
  countDocumentLines,
  isPreviewApproximatelyCenterAligned,
  isPreviewSourceLineInView,
  navigatePreviewToOutlineLineCenter,
  outlineLineFromPreviewScroll,
} from "./content-region-outline";
import {
  clampSourceLineToDocument,
  isBlockSourceLineElement,
  parseSourceLineAttr,
} from "../preview/source-line-dom";
import type { StickyScrollAlign } from "../preview/useScrollSync";
import { completeConflictReview } from "./conflict-review-focus";
import { EDITOR_STATUS_EVENT } from "./editor-status";
import { SettingsDetail } from "../settings/SettingsDetail";
import { filterCategoriesByQuery } from "../settings/settings-categories";
import type { SettingsCategoryId } from "../../application/settings/apply-settings-patch";
import type { ShellView } from "./shell-view";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import "./ContentRegion.css";

export { LARGE_FILE_CHAR_THRESHOLD };

interface ContentRegionProps {
  readonly shellView?: ShellView;
  readonly settingsCategory?: SettingsCategoryId;
  readonly settingsSearchQuery?: string;
}

function getTopVisibleLine(view: EditorView): number {
  const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 4);
  return view.state.doc.lineAt(block.from).number;
}

function focusSourceFind(view: EditorView): void {
  openSearchPanel(view);
  // The default panel selects its input on mount; explicitly focus it for
  // menu/palette requests that originate outside the editor.
  view.dom.querySelector<HTMLInputElement>(".cm-search [main-field]")?.focus();
}

export function ContentRegion({
  shellView = "explorer",
  settingsCategory = "general",
  settingsSearchQuery = "",
}: ContentRegionProps) {
  const { t } = useTranslation();
  const { settings } = useAppContext();
  const settingsHits = filterCategoriesByQuery(settingsSearchQuery, (key) =>
    t(key as "settings.categories.general"),
  );
  const highlightFieldIds =
    settingsHits.matchedFieldIdsByCategory.get(settingsCategory) ?? [];
  const settingsOpen = shellView === "settings";
  const initialized = useDocumentStore((state) => state.initialized);
  const startupPhase = useDocumentStore((state) => state.startupPhase);
  const pendingRecoverySnapshots = useDocumentStore(
    (state) => state.pendingRecoverySnapshots,
  );
  const recoveryRowErrors = useDocumentStore((state) => state.recoveryRowErrors);
  const initialize = useDocumentStore((state) => state.initialize);
  const completeRecoveryStartup = useDocumentStore(
    (state) => state.completeRecoveryStartup,
  );
  const restoreFromRecoverySnapshot = useDocumentStore(
    (state) => state.restoreFromRecoverySnapshot,
  );
  const saveAsFromRecoverySnapshot = useDocumentStore(
    (state) => state.saveAsFromRecoverySnapshot,
  );
  const discardRecoverySnapshot = useDocumentStore(
    (state) => state.discardRecoverySnapshot,
  );
  const collection = useDocumentStore((state) => state.collection);
  const applyChange = useDocumentStore((state) => state.applyChange);
  const openFromBrowserFiles = useDocumentStore((state) => state.openFromBrowserFiles);
  const service = useDocumentStore((state) => state.service);
  const acceptExternalReload = useDocumentStore((state) => state.acceptExternalReload);
  const dismissExternalReload = useDocumentStore(
    (state) => state.dismissExternalReload,
  );
  const active = getActiveDocument(collection);
  const [busySnapshotId, setBusySnapshotId] = useState<string | null>(null);
  const [line, setLine] = useState(1);
  const [column, setColumn] = useState(1);
  const [selectionLength, setSelectionLength] = useState(0);
  const [outlineLine, setOutlineLine] = useState(1);
  /** Keep needsReAlign / click co-align off React closure staleness. */
  const outlineLineRef = useRef(outlineLine);
  useEffect(() => {
    outlineLineRef.current = outlineLine;
  });
  /** Explicit sync highlight (caret / Outline / preview click) — not scroll-driven. */
  const [activeSyncLine, setActiveSyncLine] = useState<number | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [closePrompt, setClosePrompt] = useState(closeCoordinator.getPrompt());
  const [conflictFocusNonce, setConflictFocusNonce] = useState(0);
  const [previewScrollElement, setPreviewScrollElement] = useState<HTMLElement | null>(
    null,
  );
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const editorScrollRef = useRef<HTMLElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const pendingSourceFindRef = useRef<string | null>(null);
  const [previewFind, setPreviewFind] = useState<{
    documentId: string;
    focusRequest: number;
    initialQuery: string;
    returnFocus: HTMLElement | null;
  } | null>(null);
  const previewScrollRef = useRef<HTMLElement | null>(null);
  /** Suppress hook sync while Outline/explicit navigate owns dual-align. */
  const suspendScrollSyncRef = useRef(false);
  /**
   * ALS-03 sticky center: after co-align, skip continuous start-drive until
   * latched free-scroll (editor or preview wheel/pointer + real scroll) clears
   * this. Post-center CM top-visible noise and programmatic co-align
   * preview.scrollTop must NOT clear sticky — that is the confirmed fight.
   */
  const stickyAlignRef = useRef<StickyScrollAlign | null>(null);
  /** Bumped when sticky clears so useScrollSync re-runs if outlineLine unchanged. */
  const [stickyEpoch, setStickyEpoch] = useState(0);
  /** Bumped on editor doc edits (edit-correlated sync; does not release peer). */
  const [editorEditEpoch, setEditorEditEpoch] = useState(0);
  /**
   * True while coAlignToSourceLine owns an in-flight center align. Nested
   * onSelectionChange (CM scrollIntoView re-entry) skips co-align via this
   * flag — not via suspendScrollSyncRef, which must not block user clicks if
   * a prior align left it stuck.
   */
  const coAlignInFlightRef = useRef(false);
  /** Debounced edit-follow timer — waits for preview remasure after keystrokes. */
  const editFollowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * ALS-03: shared editor + preview free-scroll latch. Sticky clears + epoch
   * bump only on latched intent + real scroll — never on intent alone.
   * coAlign clears this so preview pointerdown + same-position co-align (no
   * scroll event) cannot leave a stale latch that later wipes sticky.
   */
  const freeScrollIntentRef = useRef(false);
  /** Last caret line reported via onSelectionChange — gate co-align on line change. */
  const lastSelectionLineRef = useRef<number | null>(null);
  const pendingNavigateRef = useRef<OutlineNavigateDetail | null>(null);
  const snapshotLineRef = useRef(1);
  const snapshotColumnRef = useRef(1);
  const layoutSnapshotRef = useRef<{
    documentId: string;
    layout: {
      scrollTop: number;
      scrollLeft: number;
      selectionAnchor: number;
      selectionHead: number;
      topVisibleLine: number;
      topVisibleColumn: number;
    };
  } | null>(null);
  const activeIdentityRef = useRef<{
    documentId: string;
    path?: string;
  } | null>(null);

  useEffect(() => {
    let frame: number | null = null;
    const onFind = () => {
      if (
        !active ||
        settingsOpen ||
        isDocumentInConflict(active) ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      )
        return;
      const view = editorViewRef.current;
      if (active.editorVisible) {
        if (view) focusSourceFind(view);
        return;
      }
      if (isSvgDocumentRef(active)) {
        // SVG has no rendered text document; Find uses its XML source.
        pendingSourceFindRef.current = active.id;
        service.setPaneVisibility(active.id, {
          editorVisible: true,
          previewVisible: active.previewVisible,
        });
        return;
      }
      const selection = window.getSelection();
      const selectedText =
        selection?.anchorNode &&
        previewScrollRef.current?.contains(selection.anchorNode)
          ? selection.toString().split("\n")[0]!.slice(0, 2000)
          : "";
      setPreviewFind((current) =>
        current?.documentId === active.id
          ? { ...current, focusRequest: current.focusRequest + 1 }
          : {
              documentId: active.id,
              focusRequest: 0,
              initialQuery: selectedText,
              returnFocus:
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null,
            },
      );
    };
    const scheduleFind = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      // Palette execution closes its modal and restores focus in the first frame.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(onFind);
      });
    };
    window.addEventListener(EDITOR_FIND_FOCUS_EVENT, scheduleFind);
    return () => {
      window.removeEventListener(EDITOR_FIND_FOCUS_EVENT, scheduleFind);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [active, settingsOpen, service]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    return closeCoordinator.subscribe(setClosePrompt);
  }, []);

  useEffect(() => {
    snapshotLineRef.current = line;
    snapshotColumnRef.current = column;
  }, [line, column]);

  useEffect(() => {
    activeIdentityRef.current = active
      ? {
          documentId: active.id,
          path: active.location?.canonicalPath,
        }
      : null;
  }, [active]);

  // Persist last known layout into collection when leaving a document (inactive restore).
  const previousActiveIdRef = useRef<string | null>(null);
  useEffect(() => {
    const previousId = previousActiveIdRef.current;
    const snap = layoutSnapshotRef.current;
    if (
      previousId &&
      snap &&
      snap.documentId === previousId &&
      previousId !== active?.id
    ) {
      service.setDocumentLayout(previousId, {
        ...snap.layout,
        restoreToken: collection.layouts[previousId]?.restoreToken,
      });
    }
    previousActiveIdRef.current = active?.id ?? null;
  }, [active?.id, collection.layouts, service]);

  useEffect(() => {
    navigationHistoryService.setSnapshotGetter(() => {
      const identity = activeIdentityRef.current;
      if (!identity) {
        return null;
      }
      return {
        documentId: identity.documentId,
        path: identity.path,
        line: snapshotLineRef.current,
        column: snapshotColumnRef.current,
        source: "tab",
        recordedAtMs: Date.now(),
      };
    });
    return () => {
      navigationHistoryService.setSnapshotGetter(null);
    };
  }, []);

  const handleViewReady = useCallback((view: EditorView) => {
    editorScrollRef.current = view.scrollDOM;
    editorViewRef.current = view;
    setActiveEditorView(view);
    setEditorView(view);
  }, []);

  const handleViewDestroyed = useCallback(() => {
    clearActiveEditorView(editorViewRef.current);
    editorScrollRef.current = null;
    editorViewRef.current = null;
    setEditorView(null);
  }, []);

  const handlePreviewScrollRef = useCallback((node: HTMLElement | null) => {
    previewScrollRef.current = node;
    setPreviewScrollElement(node);
  }, []);

  const editorVisible = active?.editorVisible ?? true;
  const previewVisible = active?.previewVisible ?? true;
  const paneOrder = settings.appearance.paneOrder;
  /** SVG-03: ContentRegion swaps preview host — PreviewPane Markdown path untouched. */
  const isSvgDocument = Boolean(active && isSvgDocumentRef(active));
  useEffect(() => {
    if (
      pendingSourceFindRef.current === active?.id &&
      editorVisible &&
      editorView &&
      !settingsOpen
    ) {
      pendingSourceFindRef.current = null;
      focusSourceFind(editorView);
    }
  }, [active?.id, editorView, editorVisible, settingsOpen]);

  // A tab/view change ends the rendered Find session and drops retained DOM references.
  const findDocumentId = active?.id ?? null;
  const [previousFindDocumentId, setPreviousFindDocumentId] = useState(findDocumentId);
  const [previousFindEditorVisible, setPreviousFindEditorVisible] =
    useState(editorVisible);
  if (
    previousFindDocumentId !== findDocumentId ||
    previousFindEditorVisible !== editorVisible
  ) {
    setPreviousFindDocumentId(findDocumentId);
    setPreviousFindEditorVisible(editorVisible);
    setPreviewFind(null);
  }
  /** UCHG-04: ephemeral toggle ∧ editor pane; diff stays CM-local (not React text map). */
  const unsavedHighlightEnabled = useUnsavedHighlightEnabled();
  const showUnsavedHighlight = unsavedHighlightEnabled && editorVisible;

  const split = editorVisible && previewVisible && !isSvgDocument;
  const syncLine = split ? activeSyncLine : null;

  // A selection in rendered text should reveal the corresponding source line
  // without moving the native selection, changing CM history or taking focus.
  useEffect(() => {
    const preview = previewScrollElement;
    if (!split || !preview || !editorView || settingsOpen) return;
    const onSelection = () => {
      const selection = window.getSelection();
      if (
        !selection?.focusNode ||
        !selection.anchorNode ||
        !preview.contains(selection.focusNode) ||
        !preview.contains(selection.anchorNode)
      )
        return;
      const element =
        selection.focusNode instanceof Element
          ? selection.focusNode
          : selection.focusNode.parentElement;
      if (
        !element ||
        element.closest("button,input,textarea,select,[data-preview-chrome]")
      )
        return;
      let host = element.closest<HTMLElement>("[data-source-line]");
      while (host && !isBlockSourceLineElement(host)) {
        host = host.parentElement?.closest<HTMLElement>("[data-source-line]") ?? null;
      }
      if (!host || !preview.contains(host)) return;
      const raw = parseSourceLineAttr(host.dataset.sourceLine);
      if (raw == null) return;
      const target = clampSourceLineToDocument(raw, editorView.state.doc.lines);
      setActiveSyncLine(target);
      editorView.dispatch({
        effects: CMEditorView.scrollIntoView(editorView.state.doc.line(target).from, {
          y: "nearest",
        }),
      });
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, [split, previewScrollElement, editorView, settingsOpen]);

  // Escape dismisses the sync line cue so text selection is unobscured.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      if ((event.target as Element | null)?.closest?.('[role="dialog"]')) {
        return;
      }
      setActiveSyncLine((prev) => (prev == null ? prev : null));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const beginOutlineNavigateSuspend = useCallback(() => {
    suspendScrollSyncRef.current = true;
  }, []);

  const endOutlineNavigateSuspend = useCallback(() => {
    // Hold through the next two frames so hook effects + preview scroll
    // listeners cannot reverse-nudge the editor off y:"center".
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        suspendScrollSyncRef.current = false;
      });
    });
  }, []);

  const latchFreeScrollIntent = useCallback(() => {
    freeScrollIntentRef.current = true;
  }, []);

  /**
   * Co-align editor (CM y:"center") + preview (ALS-01 center mapper) to a
   * source line. Suspends continuous sync for the duration of the align.
   * ALS-03: sets sticky center so post-center top-visible outlineLine cannot
   * start-drive the preview off midline after suspend ends.
   */
  const coAlignToSourceLine = useCallback(
    (
      rawLine: number,
      options?: {
        readonly selection?: { readonly anchor: number; readonly head: number };
        readonly focusEditor?: boolean;
      },
    ): number => {
      const view = editorViewRef.current;
      let targetLine = Math.max(1, rawLine);

      beginOutlineNavigateSuspend();
      coAlignInFlightRef.current = true;
      freeScrollIntentRef.current = false;
      stickyAlignRef.current = { line: targetLine, mode: "center" };

      try {
        if (editorVisible && view) {
          targetLine = Math.min(targetLine, view.state.doc.lines);
          const docLine = view.state.doc.line(targetLine);
          const anchor = options?.selection?.anchor ?? docLine.from;
          const head = options?.selection?.head ?? anchor;
          view.dispatch({
            ...(options?.selection ? { selection: { anchor, head } } : {}),
            effects: CMEditorView.scrollIntoView(anchor, { y: "center" }),
          });
          if (options?.focusEditor) {
            view.focus();
          }
        } else if (active) {
          targetLine = Math.min(targetLine, countDocumentLines(active.text));
        }

        stickyAlignRef.current = { line: targetLine, mode: "center" };
        lastSelectionLineRef.current = targetLine;
        outlineLineRef.current = targetLine;
        setOutlineLine(targetLine);
        setActiveSyncLine(editorVisible && previewVisible ? targetLine : null);

        requestAnimationFrame(() => {
          try {
            const preview = previewScrollRef.current;
            if (preview && active && previewVisible) {
              navigatePreviewToOutlineLineCenter(
                targetLine,
                countDocumentLines(active.text),
                preview,
              );
            }
          } finally {
            coAlignInFlightRef.current = false;
            // Always clear suspend — a thrown navigate used to leave
            // suspendScrollSyncRef stuck true, which then blocked every
            // later click/selection co-align (browser-confirmed).
            endOutlineNavigateSuspend();
          }
        });
      } catch (error) {
        coAlignInFlightRef.current = false;
        suspendScrollSyncRef.current = false;
        throw error;
      }

      return targetLine;
    },
    [
      active,
      beginOutlineNavigateSuspend,
      editorVisible,
      endOutlineNavigateSuspend,
      previewVisible,
    ],
  );

  /**
   * Same-line click recovery: CM does not emit selectionSet when the caret
   * line is unchanged, so onSelectionChange never runs. Force center co-align
   * from click; spam-gate when sticky already centers that line and preview
   * is approximately mid-aligned. Always clear free-scroll latch so
   * pointerdown-before-click cannot wipe sticky after co-align.
   */
  const coAlignFromEditorUserClick = useCallback(() => {
    if (!previewVisible || isSvgDocument || !editorVisible) {
      return;
    }
    // User click must recover even if a prior co-align left suspend stuck.
    suspendScrollSyncRef.current = false;
    if (coAlignInFlightRef.current) {
      freeScrollIntentRef.current = false;
      return;
    }

    const view = editorViewRef.current;
    if (!view) {
      return;
    }

    const caretLine = view.state.doc.lineAt(view.state.selection.main.head).number;
    const sticky = stickyAlignRef.current;
    const preview = previewScrollRef.current;
    const alreadyStickyCenter = sticky?.mode === "center" && sticky.line === caretLine;
    const previewAligned =
      preview != null &&
      active != null &&
      isPreviewApproximatelyCenterAligned(
        caretLine,
        countDocumentLines(active.text),
        preview,
      );

    if (alreadyStickyCenter && previewAligned) {
      freeScrollIntentRef.current = false;
      return;
    }

    const aligned = coAlignToSourceLine(caretLine);
    setLine(aligned);
    const docLine = view.state.doc.line(aligned);
    const head = view.state.selection.main.head;
    setColumn(Math.max(1, head - docLine.from + 1));
  }, [active, coAlignToSourceLine, editorVisible, isSvgDocument, previewVisible]);

  /**
   * After a document edit: keep the caret line visible in preview.
   * Bumps `editorEditEpoch` for edit-correlated sync. Center co-align only
   * when the caret block is out of view — do not yank when sticky is null
   * but the caret is still visible (slight free-scroll). Do not release the
   * preview peer lock here (that re-enabled start-drive yanks). Sticky +
   * layout growth without edit is handled by useScrollSync remasure /
   * ResizeObserver re-center.
   *
   * Debounced (~120ms) so preview remasure/KaTeX after the keystroke settles
   * before the in-view check — a same-frame rAF often saw stale visibility
   * and skipped follow while the caret block had already left the viewport.
   */
  const scheduleFollowCaretOnEdit = useCallback(() => {
    setEditorEditEpoch((epoch) => epoch + 1);
    if (!previewVisible || isSvgDocument || !editorVisible) {
      return;
    }
    if (editFollowTimerRef.current != null) {
      clearTimeout(editFollowTimerRef.current);
    }
    editFollowTimerRef.current = setTimeout(() => {
      editFollowTimerRef.current = null;
      if (coAlignInFlightRef.current) {
        return;
      }
      const view = editorViewRef.current;
      const preview = previewScrollRef.current;
      if (!view || !preview) {
        return;
      }
      const caretLine = view.state.doc.lineAt(view.state.selection.main.head).number;
      const maxLine = view.state.doc.lines;
      const inView = isPreviewSourceLineInView(caretLine, maxLine, preview);
      if (inView) {
        return;
      }
      suspendScrollSyncRef.current = false;
      const aligned = coAlignToSourceLine(caretLine);
      setLine(aligned);
      const docLine = view.state.doc.line(aligned);
      const head = view.state.selection.main.head;
      setColumn(Math.max(1, head - docLine.from + 1));
    }, 120);
  }, [coAlignToSourceLine, editorVisible, isSvgDocument, previewVisible]);

  useEffect(() => {
    return () => {
      if (editFollowTimerRef.current != null) {
        clearTimeout(editFollowTimerRef.current);
        editFollowTimerRef.current = null;
      }
    };
  }, []);

  const applyNavigate = useCallback(
    (detail: OutlineNavigateDetail): boolean => {
      const targetColumn = detail.column ?? 1;
      const matchLength = detail.matchLength ?? 0;
      const view = editorViewRef.current;

      // EPX-01: when editor is hidden (VM keep-mounted), skip hidden-CM
      // scrollIntoView/focus and take the preview-owned navigate path.
      if (editorVisible && view) {
        const targetLine = Math.min(Math.max(1, detail.line), view.state.doc.lines);
        const docLine = view.state.doc.line(targetLine);
        const anchor = Math.min(
          docLine.to,
          docLine.from + Math.max(0, targetColumn - 1),
        );
        const head = Math.min(docLine.to, anchor + matchLength);

        const aligned = coAlignToSourceLine(targetLine, {
          selection: { anchor, head: matchLength > 0 ? head : anchor },
          focusEditor: true,
        });
        setLine(aligned);
        setColumn(targetColumn);
        return true;
      }

      if (!previewVisible || !previewScrollRef.current || !active) {
        return false;
      }

      const aligned = coAlignToSourceLine(detail.line);
      setLine(aligned);
      setColumn(targetColumn);
      return true;
    },
    [active, coAlignToSourceLine, editorVisible, previewVisible],
  );

  const handlePreviewSourceLineActivate = useCallback(
    (rawLine: number) => {
      const maxLine = active ? countDocumentLines(active.text) : 1;
      const targetLine = clampSourceLineToDocument(rawLine, maxLine);
      void applyNavigate({ line: targetLine });
    },
    [active, applyNavigate],
  );

  const tryApplyPendingNavigate = useCallback(() => {
    const pending = pendingNavigateRef.current;
    if (!pending) {
      return;
    }

    const activePath = active?.location?.canonicalPath;
    if (pending.path && pending.path !== activePath) {
      return;
    }

    if (applyNavigate(pending)) {
      pendingNavigateRef.current = null;
    }
  }, [active?.location?.canonicalPath, applyNavigate]);

  useEffect(() => {
    if (!editorView || !active || !editorVisible) {
      return;
    }

    const onScroll = () => {
      const topLine = getTopVisibleLine(editorView);
      // ALS-03: clear sticky only when a latched free-scroll intent is followed
      // by a real scroll. Intent alone must not bump epoch (would start-drive
      // with polluted post-center top-visible outlineLine).
      if (freeScrollIntentRef.current && stickyAlignRef.current?.mode === "center") {
        freeScrollIntentRef.current = false;
        stickyAlignRef.current = null;
        setStickyEpoch((value) => value + 1);
      } else if (freeScrollIntentRef.current) {
        freeScrollIntentRef.current = false;
      }
      // While sticky center, keep selection/co-align line — do not overwrite
      // outlineLine with top-visible (that start-drives preview off midline).
      if (stickyAlignRef.current?.mode !== "center") {
        outlineLineRef.current = topLine;
        setOutlineLine((current) => (current === topLine ? current : topLine));
      }
      const sel = editorView.state.selection.main;
      layoutSnapshotRef.current = {
        documentId: active.id,
        layout: {
          scrollTop: editorView.scrollDOM.scrollTop,
          scrollLeft: editorView.scrollDOM.scrollLeft,
          selectionAnchor: sel.anchor,
          selectionHead: sel.head,
          topVisibleLine: topLine,
          topVisibleColumn: column,
        },
      };
    };

    const onFreeScrollIntent = () => {
      latchFreeScrollIntent();
    };

    const onEditorClick = () => {
      coAlignFromEditorUserClick();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "PageUp" ||
        event.key === "PageDown" ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === " "
      ) {
        latchFreeScrollIntent();
      }
    };

    const scrollDom = editorView.scrollDOM;
    scrollDom.addEventListener("scroll", onScroll, { passive: true });
    scrollDom.addEventListener("wheel", onFreeScrollIntent, { passive: true });
    scrollDom.addEventListener("pointerdown", onFreeScrollIntent);
    scrollDom.addEventListener("click", onEditorClick);
    editorView.dom.addEventListener("keydown", onKeyDown);
    onScroll();
    return () => {
      scrollDom.removeEventListener("scroll", onScroll);
      scrollDom.removeEventListener("wheel", onFreeScrollIntent);
      scrollDom.removeEventListener("pointerdown", onFreeScrollIntent);
      scrollDom.removeEventListener("click", onEditorClick);
      editorView.dom.removeEventListener("keydown", onKeyDown);
    };
  }, [
    active,
    active?.id,
    editorView,
    editorVisible,
    column,
    latchFreeScrollIntent,
    coAlignFromEditorUserClick,
  ]);

  useEffect(() => {
    service.setLayoutCaptureProvider((documentId) => {
      const snap = layoutSnapshotRef.current;
      if (!snap || snap.documentId !== documentId) {
        return collection.layouts[documentId] ?? null;
      }
      return {
        ...snap.layout,
        restoreToken: collection.layouts[documentId]?.restoreToken,
      };
    });
    return () => {
      service.setLayoutCaptureProvider(null);
    };
  }, [service, collection.layouts]);

  useEffect(() => {
    const preview = previewScrollElement;
    if (!preview || !active || !previewVisible || editorVisible || isSvgDocument) {
      return;
    }

    const onScroll = () => {
      if (freeScrollIntentRef.current) {
        freeScrollIntentRef.current = false;
        if (stickyAlignRef.current?.mode === "center") {
          stickyAlignRef.current = null;
          setStickyEpoch((value) => value + 1);
        }
      }
      // An explicit jump centers its target, so the top-visible heading may
      // be an earlier one. Keep the requested selection until user scrolling.
      if (stickyAlignRef.current?.mode === "center") return;
      const nextLine = outlineLineFromPreviewScroll(preview);
      outlineLineRef.current = nextLine;
      setOutlineLine((current) => (current === nextLine ? current : nextLine));
    };

    const onFreeScrollIntent = () => latchFreeScrollIntent();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "PageUp" ||
        event.key === "PageDown" ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === " "
      )
        latchFreeScrollIntent();
    };

    preview.addEventListener("scroll", onScroll, { passive: true });
    // This selection policy also applies when continuous pane sync is off.
    preview.addEventListener("wheel", onFreeScrollIntent, { passive: true });
    preview.addEventListener("pointerdown", onFreeScrollIntent);
    preview.addEventListener("keydown", onKeyDown);
    return () => {
      preview.removeEventListener("scroll", onScroll);
      preview.removeEventListener("wheel", onFreeScrollIntent);
      preview.removeEventListener("pointerdown", onFreeScrollIntent);
      preview.removeEventListener("keydown", onKeyDown);
    };
  }, [
    active,
    active?.id,
    editorVisible,
    isSvgDocument,
    latchFreeScrollIntent,
    previewScrollElement,
    previewVisible,
  ]);

  useEffect(() => {
    const onNavigate = (event: Event) => {
      const detail = (event as CustomEvent<OutlineNavigateDetail>).detail;
      const activePath = active?.location?.canonicalPath;

      if (detail.path && detail.path !== activePath) {
        pendingNavigateRef.current = detail;
        return;
      }

      if (!applyNavigate(detail)) {
        pendingNavigateRef.current = detail;
        return;
      }

      pendingNavigateRef.current = null;
    };

    window.addEventListener(OUTLINE_NAVIGATE_EVENT, onNavigate as EventListener);
    return () => {
      window.removeEventListener(OUTLINE_NAVIGATE_EVENT, onNavigate as EventListener);
    };
  }, [active?.location?.canonicalPath, applyNavigate]);

  useEffect(() => {
    tryApplyPendingNavigate();
  }, [active?.id, editorView, tryApplyPendingNavigate]);

  const activeId = active?.id ?? null;
  const [selectionDocId, setSelectionDocId] = useState(activeId);
  if (selectionDocId !== activeId) {
    setSelectionDocId(activeId);
    // A fresh editor need not emit a selection event until its first edit.
    setLine(1);
    setColumn(1);
    setSelectionLength(0);
    setPreviewError(null);
    setActiveSyncLine(null);
  }
  if (!split && activeSyncLine !== null) setActiveSyncLine(null);

  useEffect(() => {
    lastSelectionLineRef.current = null;
    stickyAlignRef.current = null;
    freeScrollIntentRef.current = false;
  }, [activeId]);

  const deferredStats = useMemo(() => {
    if (!active) {
      return null;
    }
    if (active.text.length > LARGE_FILE_CHAR_THRESHOLD) {
      return { words: "…", chars: "…" };
    }
    return {
      words: String(countWords(active.text)),
      chars: String(countCharacters(active.text)),
    };
  }, [active]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(EDITOR_STATUS_EVENT, {
        detail: {
          line,
          column,
          outlineLine,
          isDirty: active?.isDirty ?? false,
          isReadOnly: active?.isReadOnly ?? false,
          isConflict: active ? isDocumentInConflict(active) : false,
          isMissing: active ? isDocumentMissing(active) : false,
          encoding: active?.encoding ?? "utf-8",
          lineEnding: active?.lineEnding ?? "lf",
          words: deferredStats?.words ?? "0",
          chars: deferredStats?.chars ?? "0",
          displayName: active?.displayName ?? "",
          paneVisibility: active
            ? paneVisibilityStatusKind({
                editorVisible: active.editorVisible,
                previewVisible: active.previewVisible,
              })
            : "both",
          selectionLength:
            active && !isDocumentInConflict(active) ? selectionLength : 0,
          isLargeFile: active ? isLargeFileDocument(active.text.length) : false,
          previewError: active && !isDocumentInConflict(active) ? previewError : null,
        },
      }),
    );
  }, [line, column, outlineLine, active, deferredStats, selectionLength, previewError]);

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    // Native drag/drop is captured by Rust and emitted as opaque grants.
    if (isTauri()) {
      return;
    }
    const files = [...event.dataTransfer.files];
    const openableFiles = files.filter((file) => isOpenableTextDocumentName(file.name));
    if (openableFiles.length > 0) {
      void openFromBrowserFiles(openableFiles);
    }
  };

  if (startupPhase === "recovery") {
    return (
      <main className="content-region" id="main-content">
        <RecoveryStartupScreen
          snapshots={pendingRecoverySnapshots}
          rowErrors={recoveryRowErrors}
          busySnapshotId={busySnapshotId}
          onRestore={async (snapshotId) => {
            setBusySnapshotId(snapshotId);
            try {
              await restoreFromRecoverySnapshot(snapshotId);
            } finally {
              setBusySnapshotId(null);
            }
          }}
          onSaveAs={async (snapshotId) => {
            setBusySnapshotId(snapshotId);
            try {
              await saveAsFromRecoverySnapshot(snapshotId);
            } finally {
              setBusySnapshotId(null);
            }
          }}
          onDiscard={async (snapshotId) => {
            setBusySnapshotId(snapshotId);
            try {
              await discardRecoverySnapshot(snapshotId);
            } finally {
              setBusySnapshotId(null);
            }
          }}
          onContinue={async () => {
            await completeRecoveryStartup();
          }}
        />
      </main>
    );
  }

  if (!initialized) {
    return (
      <main className="content-region" id="main-content">
        <div className="content-region__empty">
          <p>{t("shell.content.loading")}</p>
        </div>
      </main>
    );
  }

  const conflicted = Boolean(active && isDocumentInConflict(active));
  const missing = Boolean(active && isDocumentMissing(active));
  const comparison = active ? getConflictComparison(active) : null;

  const editorPane =
    active && !conflicted ? (
      <MarkdownEditor
        key={`editor-${active.id}`}
        documentId={active.id}
        value={active.text}
        baseText={active.baseText}
        isDirty={active.isDirty}
        showUnsavedHighlight={showUnsavedHighlight}
        isReadOnly={active.isReadOnly}
        documentPath={active.location?.canonicalPath ?? null}
        hidden={!editorVisible}
        layoutRestore={collection.layouts[active.id] ?? null}
        syncHighlightLine={syncLine}
        language={isSvgDocument ? "xml" : "markdown"}
        onChange={(text) => {
          applyChange(active.id, text);
          scheduleFollowCaretOnEdit();
        }}
        onSelectionChange={(nextLine, nextColumn, nextSelectionLength) => {
          setLine(nextLine);
          setColumn(nextColumn);
          setSelectionLength(nextSelectionLength);
          // The hidden editor still owns transactions and history; it cannot
          // drive the rendered scroll position or paint a line cue.
          if (!split) {
            setActiveSyncLine(null);
            return;
          }
          const lineChanged = lastSelectionLineRef.current !== nextLine;
          lastSelectionLineRef.current = nextLine;
          // Explicit caret line change co-aligns both panes (ALS-02). Skip when
          // already suspended (Outline/preview activate owns the align).
          // ALS-03: co-align owns sticky center; do not write outlineLine here
          // for continuous start-drive — coAlignToSourceLine sets it + sticky.
          // SVG-04: no Markdown scroll-sync / source-line co-align for SVG tabs.
          const preview = previewScrollRef.current;
          const maxLine =
            editorViewRef.current?.state.doc.lines ??
            (active ? countDocumentLines(active.text) : 1);
          const caretInView =
            preview != null && isPreviewSourceLineInView(nextLine, maxLine, preview);
          // Same-line docChanged also hits onSelectionChange. If the caret
          // block is still visible, do not write outlineLine (would start-drive
          // if preview peer were released) and do not center-co-align.
          if (!lineChanged && caretInView) {
            if (stickyAlignRef.current?.mode === "center") {
              freeScrollIntentRef.current = false;
            }
            if (!isSvgDocument) {
              setActiveSyncLine(nextLine);
            }
            return;
          }
          // Same-line re-co-align when sticky cleared, outlineLine diverged
          // (post free-scroll top-visible ≠ caret), and caret out of view.
          const needsReAlign =
            stickyAlignRef.current == null &&
            outlineLineRef.current !== nextLine &&
            !caretInView;
          if (
            (lineChanged || needsReAlign) &&
            previewVisible &&
            !coAlignInFlightRef.current &&
            !isSvgDocument
          ) {
            // Clear any stuck suspend from a prior failed align so continuous
            // sync + click recovery stay healthy (browser-confirmed).
            suspendScrollSyncRef.current = false;
            coAlignToSourceLine(nextLine);
            return;
          }
          // Same-line caret click while sticky: drop free-scroll latch so
          // incidental CM scrollIntoView cannot clear sticky (pointerdown race).
          if (stickyAlignRef.current?.mode === "center") {
            freeScrollIntentRef.current = false;
          }
          outlineLineRef.current = nextLine;
          setOutlineLine(nextLine);
          if (!isSvgDocument) {
            setActiveSyncLine(nextLine);
          }
        }}
        onViewReady={handleViewReady}
        onViewDestroyed={handleViewDestroyed}
      />
    ) : null;

  const previewPane =
    active && !conflicted ? (
      isSvgDocument ? (
        <SvgDocumentPreview
          key={`svg-preview-${active.id}`}
          source={active.text}
          documentPath={active.location?.canonicalPath ?? null}
          displayName={active.displayName}
          previewScrollRef={previewScrollRef}
          onPreviewScrollRef={handlePreviewScrollRef}
          onRenderErrorChange={setPreviewError}
          enabled={previewVisible}
        />
      ) : (
        <PreviewPane
          key={`preview-${active.id}`}
          documentId={active.id}
          markdown={active.text}
          readOnly={active.isReadOnly}
          onRequestSource={() => {
            service?.setPaneVisibility(active.id, {
              editorVisible: true,
              previewVisible: true,
            });
          }}
          documentPath={active.location?.canonicalPath ?? null}
          editorLine={outlineLine}
          highlightLine={syncLine}
          editorScrollRef={editorScrollRef}
          previewScrollRef={previewScrollRef}
          onPreviewScrollRef={handlePreviewScrollRef}
          suspendScrollSyncRef={suspendScrollSyncRef}
          stickyAlignRef={stickyAlignRef}
          freeScrollIntentRef={freeScrollIntentRef}
          stickyEpoch={stickyEpoch}
          editorEditEpoch={editorEditEpoch}
          onSourceLineActivate={split ? handlePreviewSourceLineActivate : undefined}
          onRenderErrorChange={setPreviewError}
          enabled={previewVisible}
        />
      )
    ) : null;

  const handleCloseChoice = (choice: ClosePromptChoice) => {
    const labels = {
      title: t("shell.closePrompt.title"),
      unsavedMessage: t("shell.closePrompt.unsaved"),
      conflictMessage: t("shell.closePrompt.conflict"),
    };
    if (choice === "review") {
      const documentId = closePrompt?.documentId;
      if (!documentId) {
        return;
      }
      void completeConflictReview({
        documentId,
        resolveReview: () => closeCoordinator.resolvePrompt(service, "review", labels),
        focusDocument: (id) => {
          service.focusDocument(id);
        },
        requestFocus: () => {
          setConflictFocusNonce((value) => value + 1);
        },
      });
      return;
    }
    void completeClosePromptChoice(service, choice, labels);
  };

  return (
    <main
      className="content-region"
      id="main-content"
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleDrop}
    >
      {settingsOpen ? (
        <SettingsDetail
          category={settingsCategory}
          searchQuery={settingsSearchQuery}
          highlightFieldIds={highlightFieldIds}
        />
      ) : null}
      {/* Keep editor mounted while Settings is open so CodeMirror history survives. */}
      <div
        className="content-region__document-host"
        hidden={settingsOpen}
        inert={settingsOpen ? true : undefined}
        aria-hidden={settingsOpen}
      >
        {active ? (
          <div className="content-region__workspace">
            {previewFind?.documentId === active.id &&
            !editorVisible &&
            !conflicted &&
            !settingsOpen ? (
              <PreviewFindBar
                key={active.id}
                scrollRoot={previewScrollElement}
                focusRequest={previewFind.focusRequest}
                initialQuery={previewFind.initialQuery}
                onClose={() => {
                  const target = previewFind.returnFocus;
                  setPreviewFind(null);
                  if (previewScrollElement?.contains(document.activeElement)) return;
                  if (target?.isConnected && target.closest(".preview-pane"))
                    target.focus({ preventScroll: true });
                  else previewScrollElement?.focus({ preventScroll: true });
                }}
              />
            ) : null}
            {active.isReadOnly ? (
              <div className="content-region__banner" role="status">
                {t("shell.content.readOnly")}
              </div>
            ) : null}
            {conflicted ? <ConflictBanner /> : null}
            <RecoveryProtectionBanner />
            {!conflicted && missing && active ? (
              <MissingDocumentBanner
                documentId={active.id}
                onRecreate={(documentId) => {
                  void service.recreateDeletedDocument(documentId);
                }}
                onSaveAs={(documentId) => {
                  void service.saveDocumentAs(documentId).catch((error: unknown) => {
                    notifyInvokeError(error, (key) =>
                      t(key as "errors.fileOperationFailed"),
                    );
                  });
                }}
                onClose={(documentId) => {
                  void closeCoordinator.requestCloseTab(service, documentId, {
                    title: t("shell.closePrompt.title"),
                    unsavedMessage: t("shell.closePrompt.unsaved"),
                    conflictMessage: t("shell.closePrompt.conflict"),
                  });
                }}
              />
            ) : null}
            {!conflicted &&
            !missing &&
            active.externalChange.kind === "reloading" &&
            settings.files.cleanExternalChange === "prompt" ? (
              <ExternalReloadBanner
                documentId={active.id}
                onReload={(documentId) => {
                  void acceptExternalReload(documentId);
                }}
                onKeep={dismissExternalReload}
              />
            ) : null}
            {conflicted && comparison ? (
              <ConflictPanel
                key={active.id}
                documentId={active.id}
                baseText={comparison.baseText}
                localText={comparison.localText}
                diskText={comparison.diskText}
                diskFingerprint={comparison.diskFingerprint}
                focusNonce={conflictFocusNonce}
              />
            ) : (
              <SplitPane
                label={t("preview.split.resize")}
                paneOrder={paneOrder}
                editorVisible={editorVisible}
                previewVisible={previewVisible}
                editor={editorPane}
                preview={previewPane}
              />
            )}
          </div>
        ) : (
          <div className="content-region__empty">
            <h1>{t("shell.content.emptyTitle")}</h1>
            <p>{t("shell.content.emptyDescription")}</p>
            <div className="content-region__actions">
              <Button
                onClick={() => void getCommandRegistry().execute(COMMAND_IDS.FILE_OPEN)}
              >
                <FileText size={16} aria-hidden="true" />
                {t("commands.fileOpen")}
              </Button>
              <Button
                variant="ghost"
                onClick={() =>
                  void getCommandRegistry().execute(COMMAND_IDS.FILE_OPEN_FOLDER)
                }
              >
                <FolderOpen size={16} aria-hidden="true" />
                {t("commands.fileOpenFolder")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => void getCommandRegistry().execute(COMMAND_IDS.FILE_NEW)}
              >
                <FilePlus size={16} aria-hidden="true" />
                {t("commands.fileNew")}
              </Button>
            </div>
          </div>
        )}
      </div>
      {closePrompt ? (
        <ClosePromptDialog prompt={closePrompt} onChoice={handleCloseChoice} />
      ) : null}
    </main>
  );
}
