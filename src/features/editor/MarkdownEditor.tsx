import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { setPreviewEditingTarget } from "../../application/editor/editor-format-bridge";
import { useTranslation } from "react-i18next";
import { useAppContext } from "../../app/providers/AppProviders";
import type { DocumentId } from "../../domain/document/types";
import type { DocumentLayoutState } from "../../domain/document/document-collection";
import {
  computeUnsavedLineDiff,
  isUnsavedLineDiffEmpty,
} from "../../domain/document/unsaved-line-diff";
import { clampLayoutToText } from "../../application/documents/external-reload";
import {
  importImageAsset,
  rollbackImportedImageAsset,
} from "../../application/editor/import-image-asset";
import { clampImageAssetsRelativeDir } from "../../domain/editor/image-paste";
import { effectiveEditorSettings } from "../../domain/editor/effective-editor-settings";
import { createImageAssetAdapter } from "../../infrastructure/tauri/image-asset-adapter";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import {
  createEditorState,
  editorPhrasesCompartment,
  createEditorView,
  PROP_SYNC_ANNOTATION,
  reconfigureEditorPreferences,
} from "./editor-extensions";
import { dispatchSyncHighlightLine } from "./editor-sync-highlight";
import { dispatchUnsavedHighlight } from "./editor-unsaved-highlight";
import { ImagePasteConfirmDialog } from "./ImagePasteConfirmDialog";
import { isStaleImageInsertTarget } from "./image-insert-guard";
import type { ImagePasteCandidate } from "./image-paste-drop";
import "./MarkdownEditor.css";

/** Locked UCHG-04 trailing debounce for CM doc-change recompute. */
export const UNSAVED_HIGHLIGHT_DEBOUNCE_MS = 120;

interface MarkdownEditorProps {
  readonly documentId: DocumentId;
  readonly value: string;
  /** Session baseline (`DocumentSession.baseText`) for unsaved line chrome. */
  readonly baseText?: string;
  /** Ephemeral “Show unsaved changes” && editor pane visible. */
  readonly showUnsavedHighlight?: boolean;
  /** Lifecycle dirty; clear chrome when false even if toggle remains ON (W7). */
  readonly isDirty?: boolean;
  readonly isReadOnly: boolean;
  readonly documentPath?: string | null;
  readonly hidden?: boolean;
  readonly layoutRestore?: DocumentLayoutState | null;
  /** SYNC-04 editor cue line; independent of settings.editor.highlightActiveLine. */
  readonly syncHighlightLine?: number | null;
  /** SVG tabs: `xml` (SVG/XML highlight; no Markdown language / image-paste-as-md). */
  readonly language?: "markdown" | "plain" | "xml";
  readonly onChange: (text: string) => void;
  readonly onSelectionChange?: (
    line: number,
    column: number,
    selectionLength: number,
  ) => void;
  readonly onViewReady?: (view: EditorView) => void;
  readonly onViewDestroyed?: () => void;
}

function restoreViewFromLayout(view: EditorView, layout: DocumentLayoutState): void {
  const clamped = clampLayoutToText(layout, view.state.doc.toString());
  const lineNumber = Math.min(
    Math.max(1, clamped.topVisibleLine),
    view.state.doc.lines,
  );
  const line = view.state.doc.line(lineNumber);
  const column = Math.max(1, clamped.topVisibleColumn ?? 1);
  const linePos = Math.min(line.to, line.from + (column - 1));
  const anchor = Math.min(clamped.selectionAnchor, view.state.doc.length);
  const head = Math.min(clamped.selectionHead, view.state.doc.length);

  view.dispatch({
    selection: { anchor, head },
    effects: EditorView.scrollIntoView(linePos, { y: "start" }),
  });
}

export function MarkdownEditor({
  documentId,
  value,
  baseText = "",
  showUnsavedHighlight = false,
  isDirty = false,
  isReadOnly,
  documentPath = null,
  hidden = false,
  layoutRestore = null,
  syncHighlightLine = null,
  language = "markdown",
  onChange,
  onSelectionChange,
  onViewReady,
  onViewDestroyed,
}: MarkdownEditorProps) {
  const { t } = useTranslation();
  const { settings, notifications } = useAppContext();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const documentIdRef = useRef(documentId);
  const lastRestoreTokenRef = useRef<number | undefined>(undefined);
  const pendingRestoreRef = useRef<DocumentLayoutState | null>(null);

  const onChangeRef = useRef(onChange);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const settingsRef = useRef(settings.editor);
  const documentPathRef = useRef(documentPath);
  const relativeDirRef = useRef(
    clampImageAssetsRelativeDir(settings.files.imageAssetsRelativeDir),
  );
  const isReadOnlyRef = useRef(isReadOnly);
  const hiddenRef = useRef(hidden);
  const imagePortRef = useRef(createImageAssetAdapter());

  const onViewReadyRef = useRef(onViewReady);
  const onViewDestroyedRef = useRef(onViewDestroyed);

  const baseTextRef = useRef(baseText);
  const showUnsavedHighlightRef = useRef(showUnsavedHighlight);
  const isDirtyRef = useRef(isDirty);
  const unsavedDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const truncatedRef = useRef(false);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [unsavedTruncated, setUnsavedTruncated] = useState(false);
  const confirmResolverRef = useRef<((value: boolean) => void) | null>(null);

  const {
    fontFamily,
    fontSizePx,
    lineWrapping,
    lineNumbers,
    tabSize,
    indentWithTabs,
    highlightActiveLine,
    largeFileOverrides: {
      disableLineNumbers,
      disableActiveLineHighlight,
      forceLineWrapping,
    },
  } = settings.editor;
  const effective = useMemo(
    () =>
      effectiveEditorSettings(
        {
          fontFamily,
          fontSizePx,
          lineWrapping,
          lineNumbers,
          tabSize,
          indentWithTabs,
          highlightActiveLine,
          largeFileOverrides: {
            disableLineNumbers,
            disableActiveLineHighlight,
            forceLineWrapping,
          },
        },
        { charLength: value.length },
      ),
    [
      disableActiveLineHighlight,
      disableLineNumbers,
      fontFamily,
      fontSizePx,
      forceLineWrapping,
      highlightActiveLine,
      indentWithTabs,
      lineNumbers,
      lineWrapping,
      tabSize,
      value.length,
    ],
  );

  const cancelUnsavedDebounce = useCallback(() => {
    if (unsavedDebounceRef.current != null) {
      clearTimeout(unsavedDebounceRef.current);
      unsavedDebounceRef.current = null;
    }
  }, []);

  const applyUnsavedHighlightNow = useCallback((view: EditorView) => {
    if (!showUnsavedHighlightRef.current || !isDirtyRef.current) {
      truncatedRef.current = false;
      setUnsavedTruncated(false);
      dispatchUnsavedHighlight(view, { enabled: false, model: null });
      return;
    }
    const model = computeUnsavedLineDiff(
      baseTextRef.current,
      view.state.doc.toString(),
    );
    const truncated = model.truncated;
    if (truncatedRef.current !== truncated) {
      truncatedRef.current = truncated;
      setUnsavedTruncated(truncated);
    }
    if (isUnsavedLineDiffEmpty(model)) {
      // W7 / CR-only dirty: empty markers clear chrome while toggle may stay ON.
      dispatchUnsavedHighlight(view, { enabled: false, model: null });
      return;
    }
    dispatchUnsavedHighlight(view, { enabled: true, model });
  }, []);

  const scheduleUnsavedHighlight = useCallback(
    (view: EditorView) => {
      cancelUnsavedDebounce();
      unsavedDebounceRef.current = setTimeout(() => {
        unsavedDebounceRef.current = null;
        applyUnsavedHighlightNow(view);
      }, UNSAVED_HIGHLIGHT_DEBOUNCE_MS);
    },
    [applyUnsavedHighlightNow, cancelUnsavedDebounce],
  );

  useEffect(() => {
    onChangeRef.current = onChange;
    onSelectionChangeRef.current = onSelectionChange;
    settingsRef.current = settings.editor;
    documentPathRef.current = documentPath;
    relativeDirRef.current = clampImageAssetsRelativeDir(
      settings.files.imageAssetsRelativeDir,
    );
    isReadOnlyRef.current = isReadOnly;
    hiddenRef.current = hidden;
    onViewReadyRef.current = onViewReady;
    onViewDestroyedRef.current = onViewDestroyed;
  });

  const requestConfirm = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      confirmResolverRef.current = resolve;
      setConfirmOpen(true);
    });
  }, []);

  const settleConfirm = useCallback((value: boolean) => {
    const resolver = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmOpen(false);
    setConfirmBusy(false);
    resolver?.(value);
  }, []);

  const handleImageCandidate = useCallback(
    (candidate: ImagePasteCandidate, view: EditorView) => {
      void (async () => {
        if (!isTauri()) {
          notifications.show({
            id: `image-paste-desktop-${Date.now()}`,
            level: "info",
            message: t("editor.imagePaste.desktopOnly"),
          });
          return;
        }

        const path = documentPathRef.current;
        if (!path) {
          notifications.show({
            id: `image-paste-unsaved-${Date.now()}`,
            level: "info",
            message: t("editor.imagePaste.needsSavedDocument"),
          });
          return;
        }

        if (candidate.multiImageDrop) {
          notifications.show({
            id: `image-paste-first-only-${Date.now()}`,
            level: "info",
            message: t("editor.imagePaste.onlyFirstImage"),
          });
        }

        if (candidate.file.size > 16 * 1024 * 1024) {
          notifications.show({
            id: `image-paste-large-${Date.now()}`,
            level: "error",
            message: t("editor.imagePaste.tooLarge"),
          });
          return;
        }

        const captureDocumentId = documentIdRef.current;
        const relativeDir = relativeDirRef.current;
        // Confirm first; read clipboard/file bytes only after Insert (P7-05 Medium).
        const outcome = await importImageAsset(imagePortRef.current, {
          documentPath: path,
          relativeDir,
          fileName: candidate.file.name || null,
          extension: candidate.extension,
          byteLengthHint: candidate.file.size,
          loadBytes: () => candidate.file.arrayBuffer(),
          confirm: requestConfirm,
        });

        if (outcome.kind === "cancelled") {
          return;
        }
        if (outcome.kind === "tooLarge") {
          notifications.show({
            id: `image-paste-large-${Date.now()}`,
            level: "error",
            message: t("editor.imagePaste.tooLarge"),
          });
          return;
        }
        if (outcome.kind === "error") {
          notifications.show({
            id: `image-paste-error-${Date.now()}`,
            level: "error",
            message: t(outcome.messageKey as "editor.imagePaste.writeFailed"),
          });
          return;
        }

        if (
          isStaleImageInsertTarget(
            view,
            viewRef.current,
            captureDocumentId,
            documentIdRef.current,
          )
        ) {
          const rolled = await rollbackImportedImageAsset(
            imagePortRef.current,
            outcome.rollbackToken,
          );
          notifications.show({
            id: `image-paste-stale-${Date.now()}`,
            level: "error",
            message: t(
              rolled.ok
                ? "editor.imagePaste.writeFailed"
                : "editor.imagePaste.rollbackFailed",
            ),
          });
          return;
        }

        try {
          const selection = view.state.selection.main;
          view.dispatch({
            changes: {
              from: selection.from,
              to: selection.to,
              insert: outcome.markdown,
            },
            userEvent: "input.paste",
          });
        } catch {
          const rolled = await rollbackImportedImageAsset(
            imagePortRef.current,
            outcome.rollbackToken,
          );
          notifications.show({
            id: `image-paste-rollback-${Date.now()}`,
            level: "error",
            message: t(
              rolled.ok
                ? "editor.imagePaste.writeFailed"
                : "editor.imagePaste.rollbackFailed",
            ),
          });
        }
      })();
    },
    [notifications, requestConfirm, t],
  );

  const handleImageCandidateRef = useRef(handleImageCandidate);

  useEffect(() => {
    handleImageCandidateRef.current = handleImageCandidate;
  }, [handleImageCandidate]);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) {
      return;
    }

    const initialSettings = effectiveEditorSettings(settingsRef.current, {
      charLength: value.length,
    });
    const state = createEditorState(value, initialSettings, {
      isReadOnly,
      language,
      onUpdate: (text) => {
        onChangeRef.current(text);
      },
      onDocChanged: () => {
        const current = viewRef.current;
        if (!current) {
          return;
        }
        if (!showUnsavedHighlightRef.current) {
          cancelUnsavedDebounce();
          return;
        }
        if (!isDirtyRef.current) {
          cancelUnsavedDebounce();
          truncatedRef.current = false;
          setUnsavedTruncated(false);
          dispatchUnsavedHighlight(current, { enabled: false, model: null });
          return;
        }
        scheduleUnsavedHighlight(current);
      },
      onSelectionChange: (line, column, selectionLength) => {
        onSelectionChangeRef.current?.(line, column, selectionLength);
      },
      ...(language === "markdown"
        ? {
            imagePasteDrop: {
              isInert: () => isReadOnlyRef.current || hiddenRef.current,
              onImage: (candidate: ImagePasteCandidate, view: EditorView) => {
                handleImageCandidateRef.current(candidate, view);
              },
            },
          }
        : {}),
    });
    const view = createEditorView(parent, state);
    view.dom.addEventListener("focusin", () => setPreviewEditingTarget(null));
    viewRef.current = view;
    documentIdRef.current = documentId;
    lastRestoreTokenRef.current = undefined;
    onViewReadyRef.current?.(view);

    return () => {
      cancelUnsavedDebounce();
      view.destroy();
      viewRef.current = null;
      onViewDestroyedRef.current?.();
    };
    // Recreate the editor only when switching documents (or language kind).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional document boundary
  }, [documentId, language]);

  // Updating labels must preserve the current selection and undo history.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: editorPhrasesCompartment.reconfigure(
        EditorState.phrases.of({
          Find: t("editor.search.find"),
          Replace: t("editor.search.replaceWith"),
          next: t("editor.search.next"),
          previous: t("editor.search.previous"),
          all: t("editor.search.all"),
          "match case": t("editor.search.matchCase"),
          regexp: t("editor.search.regexp"),
          "by word": t("editor.search.wholeWord"),
          replace: t("editor.search.replace"),
          "replace all": t("editor.search.replaceAll"),
          close: t("editor.search.close"),
          "current match": t("editor.search.currentMatch"),
          "on line": t("editor.search.onLine"),
          "replaced match on line $": t("editor.search.replacedOne"),
          "replaced $ matches": t("editor.search.replacedMany"),
          "Go to line": t("editor.search.goToLine"),
          go: t("editor.search.go"),
        }),
      ),
    });
  }, [documentId, language, t]);

  // UCHG-04: immediate flush on toggle / baseline / dirty clear (not React text mapping).
  useEffect(() => {
    baseTextRef.current = baseText;
    showUnsavedHighlightRef.current = showUnsavedHighlight;
    isDirtyRef.current = isDirty;

    const view = viewRef.current;
    if (!view || documentIdRef.current !== documentId) {
      return;
    }

    cancelUnsavedDebounce();
    applyUnsavedHighlightNow(view);
  }, [
    applyUnsavedHighlightNow,
    baseText,
    cancelUnsavedDebounce,
    documentId,
    isDirty,
    showUnsavedHighlight,
  ]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || documentIdRef.current !== documentId) {
      return;
    }
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        annotations: [
          PROP_SYNC_ANNOTATION.of(true),
          Transaction.addToHistory.of(false),
        ],
      });
      // PROP_SYNC updates the doc after the UCHG flush effect may have run —
      // cancel debounce and recompute immediately against the synced doc.
      cancelUnsavedDebounce();
      applyUnsavedHighlightNow(view);
      const pending = pendingRestoreRef.current;
      if (pending) {
        restoreViewFromLayout(view, pending);
        pendingRestoreRef.current = null;
      }
    }
  }, [value, documentId, cancelUnsavedDebounce, applyUnsavedHighlightNow]);

  useEffect(() => {
    if (!layoutRestore || layoutRestore.restoreToken === undefined) {
      return;
    }
    if (layoutRestore.restoreToken === lastRestoreTokenRef.current) {
      return;
    }
    lastRestoreTokenRef.current = layoutRestore.restoreToken;
    const view = viewRef.current;
    if (!view || documentIdRef.current !== documentId) {
      pendingRestoreRef.current = layoutRestore;
      return;
    }
    const current = view.state.doc.toString();
    if (current !== value) {
      // Value sync effect will restore after replace.
      pendingRestoreRef.current = layoutRestore;
      return;
    }
    restoreViewFromLayout(view, layoutRestore);
  }, [layoutRestore, documentId, value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    reconfigureEditorPreferences(view, effective, { isReadOnly });
  }, [effective, isReadOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || documentIdRef.current !== documentId) {
      return;
    }
    dispatchSyncHighlightLine(view, syncHighlightLine);
  }, [documentId, syncHighlightLine]);

  return (
    <>
      <div
        ref={containerRef}
        className="markdown-editor"
        data-testid="markdown-editor"
        data-unsaved-highlight-truncated={unsavedTruncated ? "true" : undefined}
        title={
          unsavedTruncated ? t("shell.statusBar.unsavedHighlightTruncated") : undefined
        }
        aria-label={t("editor.label")}
        hidden={hidden}
      />
      {confirmOpen ? (
        <ImagePasteConfirmDialog
          relativeDir={clampImageAssetsRelativeDir(
            settings.files.imageAssetsRelativeDir,
          )}
          busy={confirmBusy}
          onConfirm={() => {
            setConfirmBusy(true);
            settleConfirm(true);
          }}
          onCancel={() => settleConfirm(false)}
        />
      ) : null}
    </>
  );
}
