import { useEffect, useRef, type RefObject } from "react";
import { EditorView } from "@codemirror/view";
import type { SourceLineEntry } from "../../domain/preview/types";
import {
  mapEditorLineToPreviewScroll,
  mapEditorLineToPreviewScrollCenter,
  mapPreviewScrollToEditorLine,
} from "./scroll-sync";
import {
  measureSourceLineOffsets,
  readPaddingTop,
  type MeasuredSourceLine,
} from "./source-line-dom";

/**
 * ALS-03 sticky center align (approach 1 — generation/sticky).
 *
 * Continuous syncScroll stays **start-of-window** for free scroll. After an
 * explicit center co-align (ALS-02), ContentRegion sets this ref so the hook
 * does **not** re-apply start-map from post-center top-visible (or caret)
 * `editorLine` noise. Sticky clears when free-scroll intent is latched and a
 * real editor or preview scroll follows. Do not treat suspend `.current = false`
 * as re-firing this effect. Programmatic co-align preview scrolls must not
 * clear sticky (mirror editor wheel/pointer latch policy).
 */
export interface StickyScrollAlign {
  readonly line: number;
  readonly mode: "center";
}

interface UseScrollSyncOptions {
  readonly enabled: boolean;
  readonly sourceMap: readonly SourceLineEntry[];
  readonly editorScrollRef: RefObject<HTMLElement | null>;
  readonly previewScrollRef: RefObject<HTMLElement | null>;
  /** Top-visible editor line (preferred) or cursor line driving editor→preview. */
  readonly editorLine: number;
  /**
   * When true, Outline/explicit navigate owns preview alignment — skip hook
   * editor→preview and preview→editor so they do not fight `y: "center"`.
   */
  readonly suspendSyncRef?: RefObject<boolean>;
  /**
   * When `mode: "center"`, skip continuous start-drive until ContentRegion
   * clears sticky after latched free-scroll intent + real scroll (ALS-03).
   * Preview sticky clear requires the same latch (wheel/pointer) + real scroll.
   */
  readonly stickyAlignRef?: RefObject<StickyScrollAlign | null>;
  /**
   * Shared free-scroll latch (ContentRegion). Preview wheel/pointer sets it;
   * `coAlignToSourceLine` clears it so a same-position co-align (no scroll
   * event) cannot leave a stale latch that later wipes sticky.
   */
  readonly freeScrollIntentRef?: RefObject<boolean>;
  /**
   * Bumped when sticky clears so editor→preview re-runs if `editorLine` is
   * unchanged (React would otherwise bail out).
   */
  readonly stickyEpoch?: number;
  /**
   * Bumped on editor document edits (ContentRegion `onChange`). Reserved for
   * edit-correlated sync; must **not** release the preview peer lock — that
   * re-enabled continuous start-drive and yanked after slight free-scroll (D).
   * Out-of-view caret follow is ContentRegion center co-align (`needsFollow`).
   */
  readonly editorEditEpoch?: number;
}

function scrollEditorToSourceLine(editorRoot: HTMLElement, line: number): void {
  const view = EditorView.findFromDOM(editorRoot);
  if (!view) {
    const lineElement = editorRoot.querySelector(`.cm-line:nth-child(${line})`);
    lineElement?.scrollIntoView({ block: "nearest" });
    return;
  }
  const clamped = Math.min(Math.max(1, line), view.state.doc.lines);
  const docLine = view.state.doc.line(clamped);
  view.dispatch({
    effects: EditorView.scrollIntoView(docLine.from, { y: "nearest" }),
  });
}

function isStickyCenter(stickyAlignRef?: RefObject<StickyScrollAlign | null>): boolean {
  return stickyAlignRef?.current?.mode === "center";
}

/** Nearest measured block at or before `line` (same rule as outline helpers). */
function findMeasuredEntryAtOrBefore(
  line: number,
  entries: readonly MeasuredSourceLine[],
): MeasuredSourceLine | null {
  let best: MeasuredSourceLine | null = null;
  for (const entry of entries) {
    if (entry.line > line) {
      break;
    }
    best = entry;
  }
  return best;
}

/** True when sticky.line's measured block intersects the preview viewport. */
function isStickyLineInPreviewView(
  line: number,
  entries: readonly MeasuredSourceLine[],
  preview: HTMLElement,
): boolean {
  const best = findMeasuredEntryAtOrBefore(line, entries);
  // Unmeasured / mid-remount: do not force a center yank.
  if (best == null) {
    return true;
  }
  const viewTop = preview.scrollTop;
  const viewBottom = preview.scrollTop + preview.clientHeight;
  const blockTop = best.offsetTop;
  const blockBottom = best.offsetTop + Math.max(1, best.height);
  return blockBottom > viewTop && blockTop < viewBottom;
}

/**
 * Re-apply ALS-01 center for sticky.line after remasure / layout growth.
 * No-ops when sticky is inactive, free-scroll intent is latched, scrollTop
 * is already at the center target, or the sticky line is still in view
 * (slight free-scroll must not be yanked back on edit remasure / RO).
 */
function reapplyStickyCenterScroll(options: {
  readonly preview: HTMLElement;
  readonly stickyAlignRef?: RefObject<StickyScrollAlign | null>;
  readonly intentRef: RefObject<boolean>;
  readonly lockRef: { current: "editor" | "preview" | null };
  readonly peerDriverRef: { current: "editor" | "preview" | null };
  readonly suspendSyncRef?: RefObject<boolean>;
  readonly measuredRef: { current: MeasuredSourceLine[] };
}): boolean {
  const {
    preview,
    stickyAlignRef,
    intentRef,
    lockRef,
    peerDriverRef,
    suspendSyncRef,
    measuredRef,
  } = options;
  const sticky = stickyAlignRef?.current;
  if (
    sticky?.mode !== "center" ||
    intentRef.current ||
    lockRef.current === "preview" ||
    suspendSyncRef?.current
  ) {
    return false;
  }
  const entries = measureSourceLineOffsets(preview);
  measuredRef.current = entries;
  if (entries.length === 0) {
    return false;
  }
  // Visibility gate: layout growth that pushed the block out of view must
  // re-center; slight free-scroll with the block still visible must not.
  if (isStickyLineInPreviewView(sticky.line, entries, preview)) {
    return false;
  }
  const paddingTop = readPaddingTop(preview);
  const nextTop = mapEditorLineToPreviewScrollCenter(
    sticky.line,
    entries,
    preview,
    paddingTop,
  );
  if (Math.abs(preview.scrollTop - nextTop) <= 0.5) {
    return false;
  }
  lockRef.current = "editor";
  peerDriverRef.current = "editor";
  preview.scrollTop = nextTop;
  // Drop lock synchronously — see measure-effect sticky path.
  lockRef.current = null;
  return true;
}

/** Same free-scroll keys ContentRegion latches on `editorView.dom`. */
function isEditorFreeScrollKey(key: string): boolean {
  return (
    key === "ArrowUp" ||
    key === "ArrowDown" ||
    key === "PageUp" ||
    key === "PageDown" ||
    key === "Home" ||
    key === "End" ||
    key === " "
  );
}

/**
 * Resolve the CM root that receives keydown (scrollDOM alone often misses
 * keys). Prefer `EditorView.dom`, then `.cm-editor` ancestor, else `editor`.
 */
function resolveEditorKeyTarget(editor: HTMLElement): HTMLElement {
  const viewDom = EditorView.findFromDOM(editor)?.dom;
  if (viewDom) {
    return viewDom;
  }
  return editor.closest?.(".cm-editor") ?? editor;
}

export function useScrollSync({
  enabled,
  sourceMap,
  editorScrollRef,
  previewScrollRef,
  editorLine,
  suspendSyncRef,
  stickyAlignRef,
  freeScrollIntentRef,
  stickyEpoch = 0,
  editorEditEpoch = 0,
}: UseScrollSyncOptions): void {
  /** Echo lock for the same-frame programmatic scroll write. */
  const lockRef = useRef<"editor" | "preview" | null>(null);
  /**
   * Peer free-scroll driver. While `"preview"`, suppress continuous
   * editor→preview start-drive (and stickyEpoch re-fire) until the user
   * free-scrolls the editor (wheel/pointer/PageDown–style keys). Stops
   * preview→editor→outlineLine→preview start-map snap-back without changing
   * ALS center co-align for click/selection.
   */
  const peerDriverRef = useRef<"editor" | "preview" | null>(null);
  const measuredRef = useRef<MeasuredSourceLine[]>([]);
  /**
   * Fallback when ContentRegion does not pass a shared latch (unit harness).
   * Production wires `freeScrollIntentRef` so co-align clears preview intent
   * even when scrollTop is unchanged (no scroll event under suspend).
   */
  const localFreeScrollIntentRef = useRef(false);
  const intentRef = freeScrollIntentRef ?? localFreeScrollIntentRef;
  /** Skip the mount tick — only real edits release the preview peer lock. */
  const lastEditEpochRef = useRef(editorEditEpoch);
  /**
   * One-shot empty→ready start-drive per enabled session. Edit remounts clear
   * `measuredRef` (wasEmpty again) and often reset scrollTop to 0 before the
   * measure effect runs — a second cold start would yank after free-scroll.
   */
  const coldStartAppliedRef = useRef(false);

  // Track edit epochs without releasing preview peer (see editorEditEpoch docs).
  useEffect(() => {
    lastEditEpochRef.current = editorEditEpoch;
  }, [editorEditEpoch]);

  useEffect(() => {
    if (!enabled) {
      coldStartAppliedRef.current = false;
    }
  }, [enabled]);

  useEffect(() => {
    const preview = previewScrollRef.current;
    if (!preview) {
      measuredRef.current = [];
      return;
    }
    const wasEmpty = measuredRef.current.length === 0;
    const entries = measureSourceLineOffsets(preview);
    measuredRef.current = entries;

    if (
      entries.length === 0 ||
      !enabled ||
      lockRef.current === "preview" ||
      suspendSyncRef?.current
    ) {
      return;
    }

    // Any nonempty measure consumes the one-shot cold start — including sticky
    // re-center paths. Otherwise the first paint goes through sticky and leaves
    // coldStartApplied false; a later edit remasure (wasEmpty) would start-drive.
    const allowColdStart = !coldStartAppliedRef.current;
    coldStartAppliedRef.current = true;

    // Sticky center + remasure (warm or cold): re-apply CENTER for sticky.line.
    // Layout growth above the sticky line must not leave scrollTop frozen while
    // the formula/caret block slides below the viewport.
    if (stickyAlignRef?.current?.mode === "center") {
      reapplyStickyCenterScroll({
        preview,
        stickyAlignRef,
        intentRef,
        lockRef,
        peerDriverRef,
        suspendSyncRef,
        measuredRef,
      });
      return;
    }

    // Cold start only: first empty → nonempty measurements with a stable
    // editorLine (sourceMap arrived after first paint). Never repeat after
    // that — remount flicker + editorEditEpoch peer release would otherwise
    // start-drive (slight free-scroll → ~0 → center follow).
    if (!wasEmpty || !allowColdStart || peerDriverRef.current === "preview") {
      return;
    }
    lockRef.current = "editor";
    peerDriverRef.current = "editor";
    const paddingTop = readPaddingTop(preview);
    preview.scrollTop = mapEditorLineToPreviewScroll(
      editorLine,
      entries,
      preview,
      paddingTop,
    );
    const frame = requestAnimationFrame(() => {
      lockRef.current = null;
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [
    editorLine,
    enabled,
    previewScrollRef,
    sourceMap,
    stickyAlignRef,
    suspendSyncRef,
    intentRef,
  ]);

  // Layout growth without sourceMap identity change (images/KaTeX CSS): observe
  // the scroll root and `.preview-document` (content height). Sticky center
  // re-applies; warm non-sticky resize must not start-drive (EOF no-yank).
  useEffect(() => {
    const preview = previewScrollRef.current;
    if (!enabled || !preview || typeof ResizeObserver === "undefined") {
      return;
    }

    let frame: number | null = null;
    const onResize = () => {
      if (frame != null) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        if (stickyAlignRef?.current?.mode !== "center") {
          // Refresh measurements only — do not rewrite scrollTop.
          measuredRef.current = measureSourceLineOffsets(preview);
          return;
        }
        reapplyStickyCenterScroll({
          preview,
          stickyAlignRef,
          intentRef,
          lockRef,
          peerDriverRef,
          suspendSyncRef,
          measuredRef,
        });
      });
    };

    const observer = new ResizeObserver(onResize);
    const observeTargets = () => {
      observer.disconnect();
      observer.observe(preview);
      const doc = preview.querySelector(".preview-document");
      if (doc) {
        observer.observe(doc);
      }
      const body = preview.querySelector(".preview-document__body");
      if (body) {
        observer.observe(body);
      }
    };
    observeTargets();

    return () => {
      if (frame != null) {
        cancelAnimationFrame(frame);
      }
      observer.disconnect();
    };
  }, [enabled, intentRef, previewScrollRef, sourceMap, stickyAlignRef, suspendSyncRef]);

  // Continuous editor→preview start-drive. Intentionally omits `sourceMap`:
  // remasure/remeasure identity churn must not rewrite scrollTop (EOF typing
  // near max scroll would yank upward to start-of-window). Measure effect above
  // keeps measuredRef fresh and handles empty→ready cold start; this effect
  // only writes when editorLine / policy inputs change.
  useEffect(() => {
    const preview = previewScrollRef.current;
    if (
      !enabled ||
      !preview ||
      lockRef.current === "preview" ||
      peerDriverRef.current === "preview" ||
      suspendSyncRef?.current ||
      isStickyCenter(stickyAlignRef)
    ) {
      return;
    }
    lockRef.current = "editor";
    peerDriverRef.current = "editor";
    const paddingTop = readPaddingTop(preview);
    const entries =
      measuredRef.current.length > 0
        ? measuredRef.current
        : measureSourceLineOffsets(preview);
    measuredRef.current = entries;
    preview.scrollTop = mapEditorLineToPreviewScroll(
      editorLine,
      entries,
      preview,
      paddingTop,
    );
    const frame = requestAnimationFrame(() => {
      lockRef.current = null;
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [
    editorLine,
    enabled,
    intentRef,
    previewScrollRef,
    stickyAlignRef,
    stickyEpoch,
    suspendSyncRef,
  ]);

  useEffect(() => {
    const preview = previewScrollRef.current;
    const editor = editorScrollRef.current;
    if (!enabled || !preview || !editor) {
      return;
    }

    const latchPreviewFreeScrollIntent = () => {
      intentRef.current = true;
      // Latch peer driver on intent (not only scroll) so an editor→preview
      // echo lock in the same frame cannot drop intent and leave start-drive
      // free to snap preview back.
      peerDriverRef.current = "preview";
    };

    /**
     * Editor free-scroll intent releases the preview peer lock so continuous
     * start-drive may resume on the next editorLine / stickyEpoch update.
     * Intent alone does not write preview.scrollTop.
     */
    const latchEditorFreeScrollIntent = () => {
      intentRef.current = true;
      peerDriverRef.current = "editor";
    };

    const onEditorKeyDown = (event: KeyboardEvent) => {
      if (isEditorFreeScrollKey(event.key)) {
        latchEditorFreeScrollIntent();
      }
    };

    const onPreviewScroll = () => {
      if (lockRef.current === "editor") {
        // Editor-driven continuous sync wrote preview.scrollTop — not
        // free-scroll. Keep any latched preview intent/peer driver so a
        // same-frame user wheel is not erased by the echo.
        return;
      }
      if (suspendSyncRef?.current) {
        // Co-align owns programmatic scroll. Keep sticky unless the user has
        // already latched free-scroll (wheel/pointer) — do not wipe that latch
        // here or a post-align slight free-scroll never clears sticky and later
        // remasure/RO yanks back to center.
        if (!intentRef.current) {
          return;
        }
        intentRef.current = false;
        if (stickyAlignRef) {
          stickyAlignRef.current = null;
        }
        peerDriverRef.current = "preview";
        return;
      }

      if (stickyAlignRef?.current?.mode === "center") {
        if (!intentRef.current) {
          // Programmatic co-align or layout scroll while sticky — keep midline.
          return;
        }
        intentRef.current = false;
        stickyAlignRef.current = null;
      } else if (intentRef.current) {
        intentRef.current = false;
      }

      // Preview owns free-scroll: keep driving editor, suppress start-drive
      // until the user free-scrolls the editor (not CM echo from scrollIntoView).
      peerDriverRef.current = "preview";
      lockRef.current = "preview";
      const paddingTop = readPaddingTop(preview);
      const entries =
        measuredRef.current.length > 0
          ? measuredRef.current
          : measureSourceLineOffsets(preview);
      measuredRef.current = entries;
      const line = mapPreviewScrollToEditorLine(
        preview.scrollTop,
        entries,
        preview,
        paddingTop,
      );
      scrollEditorToSourceLine(editor, line);
      requestAnimationFrame(() => {
        lockRef.current = null;
      });
    };

    // Keydown lands on CM root (`.cm-editor` / view.dom), not always scrollDOM.
    const editorKeyTarget = resolveEditorKeyTarget(editor);

    preview.addEventListener("scroll", onPreviewScroll, { passive: true });
    preview.addEventListener("wheel", latchPreviewFreeScrollIntent, {
      passive: true,
    });
    preview.addEventListener("pointerdown", latchPreviewFreeScrollIntent);
    editor.addEventListener("wheel", latchEditorFreeScrollIntent, {
      passive: true,
    });
    editor.addEventListener("pointerdown", latchEditorFreeScrollIntent);
    editor.addEventListener("keydown", onEditorKeyDown);
    if (editorKeyTarget !== editor) {
      editorKeyTarget.addEventListener("keydown", onEditorKeyDown);
    }
    return () => {
      preview.removeEventListener("scroll", onPreviewScroll);
      preview.removeEventListener("wheel", latchPreviewFreeScrollIntent);
      preview.removeEventListener("pointerdown", latchPreviewFreeScrollIntent);
      editor.removeEventListener("wheel", latchEditorFreeScrollIntent);
      editor.removeEventListener("pointerdown", latchEditorFreeScrollIntent);
      editor.removeEventListener("keydown", onEditorKeyDown);
      if (editorKeyTarget !== editor) {
        editorKeyTarget.removeEventListener("keydown", onEditorKeyDown);
      }
    };
  }, [
    editorScrollRef,
    enabled,
    freeScrollIntentRef,
    intentRef,
    previewScrollRef,
    stickyAlignRef,
    suspendSyncRef,
  ]);
}
