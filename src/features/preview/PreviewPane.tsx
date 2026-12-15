import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppContext } from "../../app/providers/AppProviders";
import type { DocumentId } from "../../domain/document/types";
import type { SourceLineEntry } from "../../domain/preview/types";
import { navigationHistoryService } from "../../application/navigation/navigation-history-store";
import { PreviewLineNumbers } from "./components/PreviewLineNumbers";
import { renderHastToReact } from "./render-hast";
import {
  isPreviewEditingLimited,
  locatePreviewSourceSelection,
  type EditableProjection,
} from "../../domain/preview/editable-projection";
import { EditableBlock } from "./EditableBlock";
import {
  getActiveEditorView,
  clearPreviewEditingTarget,
  setPreviewEditingTarget,
  type PreviewEditingTarget,
} from "../../application/editor/editor-format-bridge";
import { restoreEditableSelection } from "./editable-dom";
import type { PreviewContextValue } from "./preview-context";
import {
  getRemoteImageAllowlistRevision,
  subscribeRemoteImageAllowlist,
} from "../../application/preview/remote-image-allowlist";
import { usePreviewRender } from "./usePreviewRender";
import { useScrollSync, type StickyScrollAlign } from "./useScrollSync";
import { useCustomPreviewCss } from "./use-custom-preview-css";
import { CustomPreviewStyle } from "./CustomPreviewStyle";
import { previewTypographyStyle } from "./preview-typography";
import {
  previewHasNonCollapsedSelection,
  resolvePreviewSourceLineFromTarget,
} from "./source-line-dom";
import { usePreviewSourceHighlight } from "./usePreviewSourceHighlight";
import "katex/dist/katex.min.css";
import "./PreviewPane.css";
import "../../styles/preview-reading.css";
import "../../styles/preview-technical.css";

interface PreviewPaneProps {
  readonly documentId: DocumentId;
  readonly markdown: string;
  readonly documentPath: string | null;
  readonly editorLine: number;
  /** Explicit sync highlight line (caret / Outline / preview click); not scroll-driven. */
  readonly highlightLine?: number | null;
  readonly editorScrollRef: React.RefObject<HTMLElement | null>;
  readonly previewScrollRef: React.RefObject<HTMLElement | null>;
  readonly onPreviewScrollRef?: (node: HTMLElement | null) => void;
  readonly onSourceMapChange?: (sourceMap: readonly SourceLineEntry[]) => void;
  /** Preview pipeline error string, or null when healthy / disabled. */
  readonly onRenderErrorChange?: (error: string | null) => void;
  /** Outline/explicit navigate owns alignment while true — see useScrollSync. */
  readonly suspendScrollSyncRef?: React.RefObject<boolean>;
  /**
   * ALS-03: sticky center after co-align — continuous start-drive skipped until
   * latched free-scroll (editor or preview) clears this ref.
   */
  readonly stickyAlignRef?: React.RefObject<StickyScrollAlign | null>;
  /**
   * Shared editor/preview free-scroll latch — co-align clears so same-position
   * preview activate cannot leave a stale latch.
   */
  readonly freeScrollIntentRef?: React.RefObject<boolean>;
  /**
   * ALS-03: increments when sticky clears so the hook re-applies start-drive
   * even if `editorLine` did not change.
   */
  readonly stickyEpoch?: number;
  /**
   * Bumped on editor doc edits (edit-correlated sync; does not release peer).
   */
  readonly editorEditEpoch?: number;
  /** Preview block / gutter activate → editor jump (SYNC-04). */
  readonly onSourceLineActivate?: (line: number) => void;
  readonly enabled: boolean;
  readonly readOnly?: boolean;
  readonly onRequestSource?: () => void;
}

export function PreviewPane({
  documentId,
  markdown,
  documentPath,
  editorLine,
  highlightLine = null,
  editorScrollRef,
  previewScrollRef,
  onPreviewScrollRef,
  onSourceMapChange,
  onRenderErrorChange,
  suspendScrollSyncRef,
  stickyAlignRef,
  freeScrollIntentRef,
  stickyEpoch = 0,
  editorEditEpoch = 0,
  onSourceLineActivate,
  enabled,
  readOnly = false,
  onRequestSource,
}: PreviewPaneProps) {
  const { t } = useTranslation();
  const { settings } = useAppContext();
  const richEditingLimited = isPreviewEditingLimited(markdown);
  const [editingMessage, setEditingMessage] = useState<{
    documentId: DocumentId;
    markdown: string;
  } | null>(null);
  const [tailFrom, setTailFrom] = useState<number | null>(null);
  const registeredBlocks = useRef(
    new Map<
      EditableProjection,
      {
        node: HTMLElement;
        restored?: (selection: { from: number; to: number }) => void;
        readyForSource?: (source: string) => boolean;
      }
    >(),
  );
  const pendingSelection = useRef<{ from: number; to: number } | null>(null);
  const compositionActive = useRef(false);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const registerBlock = useCallback(
    (
      block: EditableProjection,
      node: HTMLElement | null,
      restored?: (selection: { from: number; to: number }) => void,
      readyForSource?: (source: string) => boolean,
    ) => {
      if (node) registeredBlocks.current.set(block, { node, restored, readyForSource });
      else registeredBlocks.current.delete(block);
    },
    [],
  );
  const restoreSelection = useCallback((selection: { from: number; to: number }) => {
    setEditingMessage(null);
    pendingSelection.current = selection;
    setRestoreEpoch((value) => value + 1);
  }, []);
  const cancelSelection = useCallback(() => {
    pendingSelection.current = null;
  }, []);
  const surfaceCommit = useCallback(() => {
    if (pendingSelection.current) setRestoreEpoch((value) => value + 1);
  }, []);
  const compositionActivity = useCallback((active: boolean) => {
    compositionActive.current = active;
    if (!active) setRestoreEpoch((value) => value + 1);
  }, []);
  const [paneNode, setPaneNode] = useState<HTMLElement | null>(null);
  const protectedTarget = useMemo<PreviewEditingTarget>(
    () => ({
      prepare: () => {
        setEditingMessage({ documentId, markdown });
        return false;
      },
      restore: restoreSelection,
    }),
    [documentId, markdown, restoreSelection],
  );
  const guardSelection = useCallback(() => {
    const selection = window.getSelection();
    if (
      !enabled ||
      !paneNode ||
      !selection?.anchorNode ||
      !selection.focusNode ||
      selection.isCollapsed ||
      (!paneNode.contains(selection.anchorNode) &&
        !paneNode.contains(selection.focusNode))
    )
      return;
    // A selection in a rendered code block (or across blocks) belongs to no
    // editing host. Never fall through to a previous selection in hidden CM.
    const owner =
      selection.anchorNode instanceof Element
        ? selection.anchorNode
        : selection.anchorNode.parentElement;
    if (owner?.closest('[data-preview-editable="true"]')?.contains(selection.focusNode))
      return;
    setPreviewEditingTarget(protectedTarget);
  }, [enabled, paneNode, protectedTarget]);
  useEffect(() => {
    if (!enabled || !paneNode) return;
    document.addEventListener("selectionchange", guardSelection);
    return () => {
      document.removeEventListener("selectionchange", guardSelection);
      clearPreviewEditingTarget(protectedTarget);
    };
  }, [enabled, paneNode, guardSelection, protectedTarget]);
  const [allowlistRevision, setAllowlistRevision] = useState(
    getRemoteImageAllowlistRevision,
  );

  useEffect(
    () =>
      subscribeRemoteImageAllowlist(() => {
        setAllowlistRevision(getRemoteImageAllowlistRevision());
      }),
    [],
  );

  const handlePreviewRef = useCallback(
    (node: HTMLElement | null) => {
      previewScrollRef.current = node;
      setPaneNode(node);
      onPreviewScrollRef?.(node);
    },
    [onPreviewScrollRef, previewScrollRef],
  );

  const { result, isLoading, error } = usePreviewRender({
    documentId,
    markdown,
    showFrontMatter: settings.preview.showFrontMatter,
    enabled,
  });

  const previewContext = useMemo<PreviewContextValue>(
    () => ({
      documentId,
      documentPath,
      markdown,
      editing:
        !readOnly &&
        !richEditingLimited &&
        result?.editableBlocks &&
        result.markdown !== undefined
          ? {
              blocks: result.editableBlocks,
              source: markdown,
              renderedSource: result.markdown,
              readOnly: readOnly || richEditingLimited,
              tailFrom,
              onSyntheticActivity: setTailFrom,
              blockLabel: t("preview.editing.blockLabel"),
              newParagraph: t("preview.editing.newParagraph"),
              onRefusal: () => setEditingMessage({ documentId, markdown }),
              onRestoreSelection: restoreSelection,
              onCancelSelection: cancelSelection,
              onCompositionActivity: compositionActivity,
              onSurfaceCommit: surfaceCommit,
              registerBlock,
            }
          : undefined,
      remoteImagePolicy: settings.preview.remoteImagePolicy,
      remoteImageAllowlistRevision: allowlistRevision,
      onOpenMarkdown: (path) => {
        void navigationHistoryService.navigateTo({ path, source: "link" });
      },
      onNavigateAnchor: (anchorId, line) => {
        void navigationHistoryService.navigateTo({
          documentId,
          path: documentPath ?? undefined,
          line: line ?? undefined,
          anchorId,
          source: "anchor",
        });
      },
    }),
    [
      allowlistRevision,
      result,
      readOnly,
      richEditingLimited,
      tailFrom,
      restoreSelection,
      cancelSelection,
      compositionActivity,
      surfaceCommit,
      registerBlock,
      t,
      documentId,
      documentPath,
      markdown,
      settings.preview.remoteImagePolicy,
    ],
  );

  const renderedSourceMap = result?.sourceMap;
  const sourceMap = useMemo(() => renderedSourceMap ?? [], [renderedSourceMap]);

  useEffect(() => {
    onSourceMapChange?.(sourceMap);
  }, [onSourceMapChange, sourceMap]);

  useEffect(() => {
    onRenderErrorChange?.(enabled && error ? t("preview.error") : null);
    return () => {
      onRenderErrorChange?.(null);
    };
  }, [enabled, error, onRenderErrorChange, t]);

  useScrollSync({
    enabled: enabled && !!onSourceLineActivate && settings.preview.syncScroll,
    sourceMap,
    editorScrollRef,
    previewScrollRef,
    editorLine,
    suspendSyncRef: suspendScrollSyncRef,
    stickyAlignRef,
    freeScrollIntentRef,
    stickyEpoch,
    editorEditEpoch,
  });

  const themeClass =
    settings.appearance.previewTheme === "technical"
      ? "preview-pane--technical"
      : "preview-pane--reading";

  const { appliedCss } = useCustomPreviewCss(settings.preview.customCss);

  const typographyStyle = useMemo(
    () =>
      previewTypographyStyle({
        fontSizePx: settings.preview.fontSizePx,
        fontFamily: settings.preview.fontFamily,
      }),
    [settings.preview.fontFamily, settings.preview.fontSizePx],
  );

  const content = useMemo(() => {
    if (!result) {
      return null;
    }
    // eslint-disable-next-line react-hooks/refs -- Context contains deferred DOM callbacks; the renderer never invokes them.
    return renderHastToReact(result.hast, previewContext);
  }, [previewContext, result]);

  useEffect(() => {
    const selection = pendingSelection.current;
    if (!selection || result?.markdown !== markdown) return;
    const timer = setTimeout(() => {
      if (
        pendingSelection.current !== selection ||
        compositionActive.current ||
        getActiveEditorView()?.state.doc.toString() !== markdown
      )
        return;
      // EOF may belong to both a real paragraph and the append surface. History
      // must return to the existing paragraph before considering the empty tail.
      for (const synthetic of [false, true]) {
        if (
          synthetic &&
          [...registeredBlocks.current].some(
            ([block, { node }]) =>
              !block.synthetic &&
              node.isConnected &&
              locatePreviewSourceSelection(block, selection),
          )
        )
          return;
        for (const [
          block,
          { node, restored, readyForSource },
        ] of registeredBlocks.current) {
          if (
            Boolean(block.synthetic) !== synthetic ||
            !node.isConnected ||
            !readyForSource?.(markdown) ||
            block.from > selection.from ||
            block.to < selection.to
          )
            continue;
          if (block.synthetic && selection.from !== markdown.length) continue;
          const offsets = locatePreviewSourceSelection(block, selection);
          if (!offsets) continue;
          pendingSelection.current = null;
          node.focus();
          restoreEditableSelection(node, offsets.from, offsets.to);
          restored?.(selection);
          return;
        }
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [markdown, result, restoreEpoch, content]);

  const showLineNumbers = settings.preview.lineNumbers;
  const appendBlock = useMemo<EditableProjection>(
    () => ({
      from: markdown.length,
      to: markdown.length,
      tag: "p",
      kind: "paragraph",
      text: "",
      characters: [],
      emptyOffset: markdown.length,
      continuation: "",
      synthetic: true,
      sourcePrefix:
        markdown.length === 0 || markdown.endsWith("\n\n")
          ? ""
          : markdown.endsWith("\n")
            ? "\n"
            : "\n\n",
    }),
    [markdown],
  );
  const [documentNode, setDocumentNode] = useState<HTMLElement | null>(null);

  usePreviewSourceHighlight(documentNode, highlightLine, content);

  const handleDocumentClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-preview-editable]")
      )
        return;
      if (!onSourceLineActivate) {
        return;
      }
      // EPX-02: drag-select ends with click; skip activate so editor focus
      // does not steal the preview selection (copy still works).
      if (previewHasNonCollapsedSelection(event.currentTarget)) {
        return;
      }
      const line = resolvePreviewSourceLineFromTarget(event.target);
      if (line == null) {
        return;
      }
      onSourceLineActivate(line);
    },
    [onSourceLineActivate],
  );

  const handleDocumentKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-preview-editable]")
      )
        return;
      if (!onSourceLineActivate) {
        return;
      }
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      if (previewHasNonCollapsedSelection(event.currentTarget)) {
        return;
      }
      const line = resolvePreviewSourceLineFromTarget(event.target);
      if (line == null) {
        return;
      }
      event.preventDefault();
      onSourceLineActivate(line);
    },
    [onSourceLineActivate],
  );

  // Tab may enter from a sibling, so observe it before focus moves into this pane.
  useEffect(() => {
    if (!enabled || !paneNode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") paneNode.dataset.keyboardFocus = "";
    };
    const onPointer = () => {
      delete paneNode.dataset.keyboardFocus;
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [enabled, paneNode]);

  const paneClassName = [
    "preview-pane",
    themeClass,
    showLineNumbers ? "preview-pane--line-numbers" : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section
      ref={handlePreviewRef}
      className={paneClassName}
      onMouseUpCapture={guardSelection}
      onKeyUpCapture={guardSelection}
      style={typographyStyle}
      data-custom-css={appliedCss ? "active" : undefined}
      aria-label={t("preview.title")}
      tabIndex={-1}
      aria-busy={isLoading}
      hidden={!enabled}
      aria-hidden={!enabled}
    >
      {appliedCss ? <CustomPreviewStyle css={appliedCss} /> : null}
      {isLoading && !result ? (
        <div className="preview-pane__placeholder">{t("preview.loading")}</div>
      ) : null}
      {error ? <div className="preview-pane__error">{t("preview.error")}</div> : null}
      {showLineNumbers && documentNode && paneNode ? (
        <PreviewLineNumbers
          root={documentNode}
          scrollRoot={paneNode}
          revision={content}
        />
      ) : null}
      {richEditingLimited ? (
        <div className="preview-editing__message" role="status">
          {t("preview.editing.largeDocument")}
          {onRequestSource ? (
            <button type="button" onClick={onRequestSource}>
              {t("preview.editing.openSource")}
            </button>
          ) : null}
        </div>
      ) : null}
      {editingMessage?.documentId === documentId &&
      editingMessage.markdown === markdown ? (
        <div className="preview-editing__message" role="status">
          {t("preview.editing.useSource")}
          {onRequestSource ? (
            <button type="button" onClick={onRequestSource}>
              {t("preview.editing.openSource")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setEditingMessage(null)}
            aria-label={t("preview.editing.dismiss")}
          >
            ×
          </button>
        </div>
      ) : null}
      {content ? (
        // Click/keyboard-to-source on the document surface (SYNC-04).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- preview document activates source lines
        <article
          ref={setDocumentNode}
          className="preview-document"
          onClick={handleDocumentClick}
          onKeyDown={handleDocumentKeyDown}
        >
          <div className="preview-document__body">{content}</div>
        </article>
      ) : null}
      {!readOnly && !error && !richEditingLimited ? (
        <div
          className="preview-document preview-editing__tail"
          data-append={Boolean(markdown.trim())}
        >
          <EditableBlock
            block={appendBlock}
            tag="p"
            editing={{
              blocks: [],
              source: markdown,
              renderedSource: markdown,
              readOnly,
              blockLabel: t("preview.editing.blockLabel"),
              newParagraph: t("preview.editing.newParagraph"),
              onRefusal: () => setEditingMessage({ documentId, markdown }),
              onRestoreSelection: restoreSelection,
              onCancelSelection: cancelSelection,
              onCompositionActivity: compositionActivity,
              onSurfaceCommit: surfaceCommit,
              registerBlock,
              onSyntheticActivity: setTailFrom,
            }}
            data-placeholder={
              markdown.trim()
                ? t("preview.editing.append")
                : t("preview.editing.startWriting")
            }
          />
        </div>
      ) : null}
    </section>
  );
}
