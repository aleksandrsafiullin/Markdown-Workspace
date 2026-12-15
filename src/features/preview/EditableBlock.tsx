import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import type { FormattingAction, TextSelection } from "../../domain/editor/formatting";
import {
  balancedInlineRange,
  canUnlink,
  isMatchingAtom,
} from "../../domain/editor/inline-formatting";
import {
  ChangeSet,
  EditorSelection,
  type ChangeDesc,
  type Text as EditorText,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { LARGE_FILE_CHAR_THRESHOLD } from "../../domain/diagnostics/markdown-regions";
import {
  applyFormatViaActiveEditor,
  applyPreviewSourcePatch,
  applyRedoViaActiveEditor,
  applyUndoViaActiveEditor,
  clearPreviewEditingTarget,
  getActiveEditorView,
  setPreviewEditingTarget,
  type PreviewEditingTarget,
} from "../../application/editor/editor-format-bridge";
import {
  canReplacePreviewRange,
  canFormatPreviewSelection,
  isPreviewEditingLimited,
  locatePreviewSourceSelection,
  previewEndProjection,
  previewTokenPrefixProjection,
  escapePreviewText,
  mapPreviewSelection,
  minimalTextChange,
  patchProjection,
  type EditableProjection,
} from "../../domain/preview/editable-projection";
import {
  editableDomSelection,
  editableDomText,
  insertEditablePlainText,
  restoreEditableSelection,
} from "./editable-dom";
import {
  isSafePreviewAppendBoundary,
  pendingEditableSelection,
  pointerEditableProjection,
  unchangedSiblingProjection,
} from "./editable-parser";
import type { PreviewEditingContext } from "./preview-context";

// Siblings share a worker snapshot. A focus change may use newer coordinates
// only for a revision actually produced by this preview in this editor.
const previewRevisions = new WeakMap<
  PreviewEditingContext["blocks"],
  { view: EditorView; doc: EditorText; changes: ChangeDesc }
>();

interface Props extends HTMLAttributes<HTMLElement> {
  readonly block: EditableProjection;
  readonly editing: PreviewEditingContext;
  readonly tag: string;
  readonly children?: ReactNode;
}
export function EditableBlock({ block, editing, tag, children, ...props }: Props) {
  const node = useRef<HTMLElement | null>(null);
  const contentNode = useRef<HTMLSpanElement | null>(null);
  const committedSource = useRef<string | null>(null);
  const failedHandoff = useRef(false);
  const needsReconciliation = useRef(false);
  const repaintSelection = useRef<(TextSelection & { backward: boolean }) | null>(null);
  const projection = useRef(block);
  const expected = useRef(editing.renderedSource);
  const selected = useRef<{ from: number; to: number } | null>(null);
  const focused = useRef(false);
  const composing = useRef(false);
  const target = useRef<PreviewEditingTarget | null>(null);
  const inputView = useRef<EditorView | null>(null);
  const pending = useRef<{
    block: EditableProjection;
    domStart: number;
    domText: string;
    view: EditorView;
    blankGap: boolean;
    formatting?: boolean;
  } | null>(null);
  const [display, setDisplay] = useState({ children, source: editing.renderedSource });
  const [renderEpoch, setRenderEpoch] = useState(0);
  const renderedSource = editing.renderedSource;
  const currentSource = editing.source;
  const readOnly = editing.readOnly;
  const cancelSelection = editing.onCancelSelection;
  const surfaceCommit = editing.onSurfaceCommit;
  const syntheticActivity = editing.onSyntheticActivity;
  const synthetic = block.synthetic;
  const snapshot = useRef(editing);
  useLayoutEffect(() => {
    snapshot.current = editing;
  }, [editing]);
  useLayoutEffect(() => {
    reconcileEmptySurface(node.current, contentNode.current, synthetic);
    committedSource.current = display.source;
    const restore = repaintSelection.current;
    repaintSelection.current = null;
    if (
      restore &&
      node.current &&
      document.activeElement === node.current &&
      !composing.current &&
      getActiveEditorView() === inputView.current &&
      inputView.current?.state.doc.toString() === display.source
    ) {
      restoreEditableSelection(
        node.current,
        restore.from,
        restore.to,
        restore.backward,
      );
    }
    // Converting a paragraph to e.g. a list may cause React to reuse its old
    // <p> for the *next* paragraph. Release that node before any further
    // command can mistake the new sibling's offsets for the pending selection.
    const handoff = pending.current;
    if (
      handoff?.formatting &&
      !handoff.blankGap &&
      !synthetic &&
      display.source === expected.current &&
      (handoff.block.to < block.from || handoff.block.from > block.to)
    ) {
      pending.current = null;
      focused.current = false;
      if (target.current) clearPreviewEditingTarget(target.current);
    }
    surfaceCommit?.();
  }, [display, renderEpoch, surfaceCommit, synthetic, block.from, block.to]);
  // End, an arrow or a click can supersede a format command's selection while
  // its rich markup is still in flight. Keep the new range, not the old tags.
  const refreshMovedSelection = useCallback(() => {
    const root = node.current;
    if (
      !needsReconciliation.current ||
      !focused.current ||
      !root ||
      pending.current ||
      composing.current ||
      readOnly ||
      synthetic ||
      inputView.current !== getActiveEditorView() ||
      inputView.current?.state.doc.toString() !== renderedSource ||
      expected.current !== renderedSource ||
      block.from !== projection.current.from ||
      editableDomText(root) !== block.text
    )
      return;
    const offsets = editableDomSelection(root);
    const selection = window.getSelection();
    if (document.activeElement === root && !offsets) return;
    if (offsets && selection?.rangeCount && document.activeElement === root) {
      const range = selection.getRangeAt(0);
      repaintSelection.current = {
        ...offsets,
        backward:
          selection.anchorNode === range.endContainer &&
          selection.anchorOffset === range.endOffset &&
          !selection.isCollapsed,
      };
    }
    restoreTrustedContainer(root, contentNode.current);
    needsReconciliation.current = false;
    projection.current = block;
    setDisplay({ children, source: renderedSource });
    setRenderEpoch((value) => value + 1);
  }, [readOnly, synthetic, renderedSource, block, children]);
  useLayoutEffect(refreshMovedSelection, [refreshMovedSelection]);
  useEffect(() => {
    // React/worker snapshots can lag several native keystrokes. The live editor is
    // authoritative: never replace an active DOM whose accepted source still matches it.
    const liveView = getActiveEditorView();
    const liveSource = liveView?.state.doc.toString();
    if (
      synthetic &&
      (liveSource !== expected.current ||
        (inputView.current && liveView !== inputView.current))
    )
      syntheticActivity?.(null);
    if (
      pending.current &&
      (readOnly || pending.current.view !== liveView || liveSource !== expected.current)
    ) {
      // A fresh external tree must never re-authorize a previous handoff's
      // coordinates by replacing its expected source with the new document.
      pending.current = null;
      needsReconciliation.current = true;
      if (target.current) clearPreviewEditingTarget(target.current);
      cancelSelection?.();
      focused.current = false;
    }
    if (
      (focused.current ||
        (synthetic && pending.current) ||
        (composing.current && pending.current) ||
        (pending.current?.blankGap && pending.current.block.text.length === 0)) &&
      liveSource === expected.current
    )
      return;
    if (liveSource !== renderedSource) {
      // An external/source-view update invalidates input immediately, but its stale
      // worker tree must not repaint the newer buffer. Input guards remain active.
      focused.current = false;
      return;
    }
    projection.current = block;
    expected.current = renderedSource;
    focused.current = false;
    let cancelled = false;
    queueMicrotask(() => {
      const currentSource = getActiveEditorView()?.state.doc.toString();
      if (cancelled || currentSource !== renderedSource) return;
      if (
        (focused.current ||
          (synthetic && pending.current) ||
          (composing.current && pending.current) ||
          (pending.current?.blankGap && pending.current.block.text.length === 0)) &&
        currentSource === expected.current
      )
        return;
      const reset =
        needsReconciliation.current ||
        Boolean(pending.current) ||
        (node.current !== null && editableDomText(node.current) !== block.text) ||
        restoreTrustedContainer(node.current, contentNode.current);
      restoreTrustedContainer(node.current, contentNode.current);
      needsReconciliation.current = false;
      setDisplay((current) =>
        current.children === children && current.source === renderedSource
          ? current
          : { children, source: renderedSource },
      );
      if (reset) setRenderEpoch((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [
    block,
    children,
    renderedSource,
    currentSource,
    readOnly,
    cancelSelection,
    synthetic,
    syntheticActivity,
  ]);
  useEffect(
    () => () => {
      if (target.current) clearPreviewEditingTarget(target.current);
      pending.current = null;
    },
    [],
  );

  function refuse() {
    editing.onRefusal();
  }
  function recordPreviewRevision(
    view: EditorView,
    patch?: { from: number; to: number; insert: string },
  ) {
    // A toolbar or history command can outlive the worker snapshot that
    // installed its target. Only record against the last committed tree.
    const { blocks, renderedSource } = snapshot.current;
    const previous = previewRevisions.get(blocks);
    const before = expected.current;
    const base = before === renderedSource;
    if (
      isPreviewEditingLimited(before) ||
      view.state.doc.length > LARGE_FILE_CHAR_THRESHOLD ||
      (!base && (previous?.view !== view || previous.doc.toString() !== before))
    )
      return;
    const edit = patch ?? minimalTextChange(before, view.state.doc.toString());
    const step = ChangeSet.of(edit, before.length).desc;
    const changes = !base && previous ? previous.changes.composeDesc(step) : step;
    previewRevisions.set(blocks, { view, doc: view.state.doc, changes });
  }
  function safeInputProjection(current: EditableProjection): boolean {
    return (
      !current.synthetic ||
      current.text.length > 0 ||
      isSafePreviewAppendBoundary(expected.current, current.sourcePrefix ?? "")
    );
  }
  function resetRejectedInput() {
    pending.current = null;
    editing.onCancelSelection?.();
    focused.current = false;
    restoreTrustedContainer(node.current, contentNode.current);
    setDisplay({ children, source: editing.renderedSource });
    setRenderEpoch((value) => value + 1);
  }
  function syncSelection(action: FormattingAction, repeat?: TextSelection): boolean {
    const root = node.current;
    const view = getActiveEditorView();
    if (
      !root ||
      failedHandoff.current ||
      editing.readOnly ||
      isPreviewEditingLimited(expected.current) ||
      !view ||
      view.state.readOnly ||
      (pending.current && pending.current.view !== view) ||
      view.state.doc.toString() !== expected.current
    ) {
      refuse();
      return false;
    }
    const browserSelection = window.getSelection();
    const ownsSelection = Boolean(
      (browserSelection?.anchorNode && root.contains(browserSelection.anchorNode)) ||
      (browserSelection?.focusNode && root.contains(browserSelection.focusNode)),
    );
    const offsets =
      editableDomSelection(root, true) ??
      (ownsSelection || (browserSelection?.rangeCount && !browserSelection.isCollapsed)
        ? null
        : selected.current);
    // React may have just replaced a text node with <strong>/<em>, collapsing
    // the DOM range before the preview can restore it. A deliberate pointer or
    // arrow move reclaims the projection and cancels this pending handoff.
    if (
      pending.current?.formatting &&
      !composing.current &&
      repeat &&
      repeat.from !== repeat.to &&
      offsets?.from === offsets?.to &&
      browserSelection?.isCollapsed &&
      view.state.selection.main.from === repeat.from &&
      view.state.selection.main.to === repeat.to
    )
      return true;
    if (!offsets) {
      refuse();
      return false;
    }
    const current = pending.current?.block ?? projection.current;
    let from = offsets.from - (pending.current?.domStart ?? 0);
    const to = offsets.to - (pending.current?.domStart ?? 0);
    if (
      from === 0 &&
      to > 0 &&
      current.kind === "listItem" &&
      current.text[0] === " " &&
      current.characters[0]?.protected
    )
      from++;
    let range = mapPreviewSelection(current, from, to);
    const undoing = range && range.from === repeat?.from && range.to === repeat.to;
    if (range && !undoing && !canFormatPreviewSelection(current, from, to, action)) {
      if (action === "bold" || action === "italic" || action === "strikethrough")
        range = balancedInlineRange(expected.current, range);
      else if (action !== "link" || !canUnlink(expected.current, range)) range = null;
    }
    const atom = current.characters[from];
    if (
      !range &&
      !current.ambiguous &&
      atom?.protected &&
      to === from + 1 &&
      isMatchingAtom(expected.current, atom, action)
    )
      range = atom;
    if (!range || !safeInputProjection(current) || composing.current) {
      refuse();
      return false;
    }
    selected.current = offsets;
    view.dispatch({ selection: EditorSelection.single(range.from, range.to) });
    return true;
  }
  function activate(reclaim = false) {
    const root = node.current;
    if (!root || editing.readOnly) return;
    const view = getActiveEditorView();
    if (
      reclaim &&
      pending.current &&
      !composing.current &&
      view &&
      !view.state.readOnly &&
      pending.current.view === view &&
      inputView.current === view &&
      view.state.doc.toString() === expected.current
    ) {
      const fresh = pointerEditableProjection(
        expected.current,
        projection.current,
        editableDomText(root),
      );
      if (fresh) {
        if (pending.current.formatting && committedSource.current !== expected.current)
          needsReconciliation.current = true;
        pending.current = null;
        projection.current = fresh;
        focused.current = true;
        failedHandoff.current = false;
        // A deliberate new selection supersedes an earlier handoff's
        // queued caret restoration, even before the worker has caught up.
        cancelSelection?.();
      }
    }
    if (
      pending.current &&
      !composing.current &&
      pending.current.view === getActiveEditorView() &&
      getActiveEditorView()?.state.doc.toString() === editing.renderedSource &&
      expected.current === editing.renderedSource &&
      committedSource.current === expected.current &&
      editableDomText(root) === block.text
    ) {
      // A genuine new pointer/focus selection can reclaim the latest complete
      // parser projection after the temporary token caret has settled.
      pending.current = null;
      projection.current = block;
      focused.current = true;
    }
    if (
      (!focused.current ||
        failedHandoff.current ||
        view?.state.doc.toString() !== expected.current) &&
      !pending.current
    ) {
      const local = previewRevisions.get(editing.blocks);
      const live = view?.state.doc.toString();
      const domText = editableDomText(root);
      const sibling =
        view &&
        !view.state.readOnly &&
        live !== undefined &&
        live !== editing.renderedSource &&
        (committedSource.current === editing.renderedSource ||
          (expected.current === editing.renderedSource &&
            inputView.current === view &&
            projection.current.from === block.from &&
            projection.current.to === block.to &&
            projection.current.kind === block.kind &&
            projection.current.text === domText)) &&
        local?.view === view &&
        local.doc === view.state.doc
          ? unchangedSiblingProjection(
              editing.renderedSource,
              live,
              editing.blocks,
              block,
              domText,
              local.changes,
            )
          : null;
      projection.current = sibling ?? block;
      expected.current = sibling && live !== undefined ? live : editing.renderedSource;
      if (domText !== block.text || live !== expected.current) {
        // Focus or a click while the renderer catches up is not an edit.
        // Reject only a subsequent mutation that still cannot be mapped.
        failedHandoff.current = true;
        claimTarget();
        return;
      }
      focused.current = true;
      failedHandoff.current = false;
    }
    claimTarget();
    inputView.current = getActiveEditorView();
    let offsets = editableDomSelection(root);
    const browserSelection = window.getSelection();
    if (
      (!offsets || (offsets.from === 0 && offsets.to === 0)) &&
      (!browserSelection?.rangeCount || browserSelection.isCollapsed) &&
      projection.current.synthetic &&
      projection.current.text.length === 0 &&
      editableDomText(root) === "" &&
      getActiveEditorView()?.state.doc.toString() === expected.current
    ) {
      // An empty native editing host can focus without placing a DOM caret.
      // Claim its sole trusted source boundary after keyboard/pointer activation.
      const trusted = contentNode.current;
      browserSelection?.collapse(trusted && root.contains(trusted) ? trusted : root, 0);
      offsets = editableDomSelection(root);
    }
    selected.current = offsets;
  }
  function claimTarget() {
    const current: PreviewEditingTarget = {
      prepare: syncSelection,
      newParagraph: editing.newParagraph,
      appendPrefix: () => {
        const block = pending.current?.block ?? projection.current;
        return block.synthetic && !block.text ? (block.sourcePrefix ?? "") : "";
      },
      restore: (selection) => {
        beginHandoff(selection, true);
      },
      restoreWhenRendered: editing.onRestoreSelection,
    };
    target.current = current;
    setPreviewEditingTarget(current);
  }
  function tokenCaretProjection(current: EditableProjection, domStart: number) {
    const root = node.current;
    const view = getActiveEditorView();
    const offsets = root ? editableDomSelection(root) : null;
    const caret = view?.state.selection.main;
    if (
      !offsets ||
      offsets.from !== offsets.to ||
      !caret ||
      caret.from !== caret.to ||
      view?.state.doc.toString() !== expected.current
    )
      return null;
    const relative = offsets.from - domStart;
    const mapped = mapPreviewSelection(current, relative, relative);
    if (
      mapped?.from === caret.from ||
      current.characters[relative - 1]?.to !== caret.from
    )
      return null;
    const prefix = previewTokenPrefixProjection(current, relative);
    return prefix ? { block: prefix.block, domStart: domStart + prefix.start } : null;
  }
  function beginHandoff(selection: { from: number; to: number }, alignDom = false) {
    const root = node.current;
    const view = getActiveEditorView();
    if (!root || !view || editing.readOnly || view.state.readOnly) return;
    recordPreviewRevision(view);
    const source = view.state.doc.toString();
    const next = pendingEditableSelection(source, selection);
    // Advanced destinations remain guarded until the safe renderer is ready.
    // Keeping focus still lets their normal global shortcuts work.
    pending.current = null;
    failedHandoff.current = true;
    focused.current = false;
    if (next) {
      if (alignDom) {
        const before = editableDomText(root);
        const change = minimalTextChange(before, next.displayText);
        if (
          !before.slice(change.from, change.to).includes("\uFFFC") &&
          !change.insert.includes("\uFFFC")
        ) {
          restoreEditableSelection(root, change.from, change.to);
          if (change.from !== change.to || change.insert)
            insertEditablePlainText(root, change.insert);
          restoreEditableSelection(root, next.domFrom, next.domTo);
        } else if (before === next.displayText) {
          restoreEditableSelection(root, next.domFrom, next.domTo);
        }
      }
      const offsets = editableDomSelection(root);
      if (offsets) {
        const domStart = offsets.from - next.from;
        const domText = editableDomText(root);
        if (
          domStart >= 0 &&
          domText.slice(domStart, domStart + next.block.text.length) === next.block.text
        ) {
          pending.current = {
            block: next.block,
            domStart,
            domText,
            view,
            blankGap: next.blankGap,
            formatting: alignDom,
          };
          expected.current = source;
          failedHandoff.current = false;
          if (synthetic) editing.onSyntheticActivity?.(null);
        }
      }
    }
    reconcileEmptySurface(root, contentNode.current, synthetic);
    // A successful command may deliberately produce a non-editable object
    // (formula, image, code, rule). Keep its exact CodeMirror selection for
    // repeat-to-remove instead of reporting a failed edit or targeting old DOM.
    if (failedHandoff.current) {
      if (target.current) clearPreviewEditingTarget(target.current);
    } else {
      root.focus();
    }
    if (next) editing.onRestoreSelection(selection);
    else editing.onCancelSelection?.();
  }
  function commitPendingInput(): void {
    const state = pending.current;
    const root = node.current;
    if (!state || !root) return;
    const after = editableDomText(root);
    const change = minimalTextChange(state.domText, after);
    if (change.from === change.to && !change.insert) return;
    const from = change.from - state.domStart;
    const to = change.to - state.domStart;
    const range = mapPreviewSelection(state.block, from, to);
    const escaped = escapePreviewText(change.insert);
    if (
      editing.readOnly ||
      failedHandoff.current ||
      isPreviewEditingLimited(expected.current) ||
      state.view !== getActiveEditorView() ||
      !range ||
      !canReplacePreviewRange(state.block, from, to) ||
      change.insert.includes("\n") ||
      !applyPreviewSourcePatch(expected.current, range.from, range.to, escaped)
    ) {
      refuse();
      resetRejectedInput();
      return;
    }
    recordPreviewRevision(state.view, {
      from: range.from,
      to: range.to,
      insert: escaped,
    });
    expected.current =
      expected.current.slice(0, range.from) +
      escaped +
      expected.current.slice(range.to);
    reconcileEmptySurface(root, contentNode.current, synthetic);
    if (isPreviewEditingLimited(expected.current)) {
      pending.current = null;
      focused.current = false;
      editing.onCancelSelection?.();
      return;
    }
    state.block =
      patchProjection(state.block, from, to, change.insert, escaped) ?? state.block;
    state.domText = after;
    const offsets = editableDomSelection(root);
    const affinity = tokenCaretProjection(state.block, state.domStart);
    if (affinity) {
      state.block = affinity.block;
      state.domStart = affinity.domStart;
    }
    const selection =
      offsets &&
      mapPreviewSelection(
        state.block,
        offsets.from - state.domStart,
        offsets.to - state.domStart,
      );
    if (selection) editing.onRestoreSelection(selection);
  }
  function commitInput(): void {
    const root = node.current;
    if (!root) return;
    if (pending.current) {
      commitPendingInput();
      return;
    }
    if (
      failedHandoff.current ||
      (!focused.current && committedSource.current !== expected.current)
    ) {
      refuse();
      resetRejectedInput();
      return;
    }
    const current = projection.current;
    const change = minimalTextChange(current.text, editableDomText(root));
    if (!change.insert && change.from === change.to) return;
    const range = mapPreviewSelection(current, change.from, change.to);
    if (
      editing.readOnly ||
      isPreviewEditingLimited(expected.current) ||
      !safeInputProjection(current) ||
      !range ||
      !canReplacePreviewRange(current, change.from, change.to) ||
      change.insert.includes("\n")
    ) {
      refuse();
      resetRejectedInput();
      return;
    }
    const escaped =
      (current.text.length === 0 ? (current.sourcePrefix ?? "") : "") +
      escapePreviewText(change.insert);
    if (!applyPreviewSourcePatch(expected.current, range.from, range.to, escaped)) {
      refuse();
      resetRejectedInput();
      return;
    }
    const view = getActiveEditorView();
    if (view)
      recordPreviewRevision(view, { from: range.from, to: range.to, insert: escaped });
    expected.current =
      expected.current.slice(0, range.from) +
      escaped +
      expected.current.slice(range.to);
    reconcileEmptySurface(root, contentNode.current, synthetic);
    if (isPreviewEditingLimited(expected.current)) {
      focused.current = false;
      return;
    }
    projection.current =
      patchProjection(current, change.from, change.to, change.insert, escaped) ??
      current;
    const affinity = tokenCaretProjection(projection.current, 0);
    if (affinity && view)
      pending.current = {
        ...affinity,
        domText: editableDomText(root),
        view,
        blankGap: false,
      };
    focused.current = true;
    claimTarget();
    selected.current = editableDomSelection(root);
    if (current.synthetic) editing.onSyntheticActivity?.(projection.current.from);
  }
  function validSelection(deleting?: "backward" | "forward"): boolean {
    const root = node.current;
    if (
      !root ||
      editing.readOnly ||
      failedHandoff.current ||
      (!focused.current &&
        !pending.current &&
        committedSource.current !== expected.current) ||
      isPreviewEditingLimited(expected.current)
    ) {
      refuse();
      return false;
    }
    const offsets = editableDomSelection(root);
    if (!offsets) {
      refuse();
      return false;
    }
    const current = pending.current?.block ?? projection.current;
    let from = offsets.from - (pending.current?.domStart ?? 0);
    let to = offsets.to - (pending.current?.domStart ?? 0);
    if (from === to && deleting) {
      if (deleting === "backward") {
        from--;
        while (
          from > 0 &&
          current.characters[from]?.from === current.characters[from - 1]?.from
        )
          from--;
        if (from > 0 && /[\uDC00-\uDFFF]/.test(current.text[from] ?? "")) from--;
      } else {
        to++;
        while (
          to < current.characters.length &&
          current.characters[to - 1]?.from === current.characters[to]?.from
        )
          to++;
        if (
          to < current.text.length &&
          /[\uD800-\uDBFF]/.test(current.text[to - 1] ?? "")
        )
          to++;
      }
    }
    if (
      !safeInputProjection(current) ||
      !canReplacePreviewRange(current, from, to) ||
      (pending.current && pending.current.view !== getActiveEditorView()) ||
      getActiveEditorView()?.state.doc.toString() !== expected.current
    ) {
      refuse();
      return false;
    }
    return true;
  }
  function paragraphBreak() {
    const root = node.current;
    if (!root || !validSelection()) return;
    const offsets = editableDomSelection(root)!;
    const current = pending.current?.block ?? projection.current;
    const from = offsets.from - (pending.current?.domStart ?? 0);
    const to = offsets.to - (pending.current?.domStart ?? 0);
    const range = mapPreviewSelection(current, from, to)!;
    const char = current.characters[from] ?? current.characters[from - 1];
    if (current.kind === "tableCell" || char?.nested) {
      refuse();
      return;
    }
    const insertion =
      current.kind === "listItem"
        ? `\n${current.continuation}`
        : current.continuation
          ? `\n${current.continuation}`
          : "\n\n";
    if (!applyPreviewSourcePatch(expected.current, range.from, range.to, insertion)) {
      refuse();
      return;
    }
    insertProvisionalLines(root, ["", ""]);
    beginHandoff({
      from: range.from + insertion.length,
      to: range.from + insertion.length,
    });
  }
  function plainIngress(text: string) {
    const normalized = text.replace(/\r\n?/g, "\n");
    if (normalized.includes("\n")) {
      if (!validSelection() || !node.current) return;
      const offsets = editableDomSelection(node.current)!;
      const current = pending.current?.block ?? projection.current;
      const from = offsets.from - (pending.current?.domStart ?? 0);
      const to = offsets.to - (pending.current?.domStart ?? 0);
      const char = current.characters[from] ?? current.characters[from - 1];
      if (current.kind === "tableCell" || char?.nested) {
        refuse();
        return;
      }
      const range = mapPreviewSelection(current, from, to)!;
      const separator =
        current.kind === "listItem" || current.continuation
          ? `\n${current.continuation}`
          : "\n\n";
      const insert =
        (current.text.length === 0 ? (current.sourcePrefix ?? "") : "") +
        normalized.split("\n").map(escapePreviewText).join(separator);
      if (!applyPreviewSourcePatch(expected.current, range.from, range.to, insert)) {
        refuse();
        return;
      }
      const nextSource =
        expected.current.slice(0, range.from) +
        insert +
        expected.current.slice(range.to);
      if (isPreviewEditingLimited(nextSource)) {
        expected.current = nextSource;
        pending.current = null;
        focused.current = false;
        editing.onCancelSelection?.();
        return;
      }
      insertProvisionalLines(node.current, normalized.split("\n"));
      reconcileEmptySurface(node.current, contentNode.current, synthetic);
      beginHandoff({
        from: range.from + insert.length,
        to: range.from + insert.length,
      });
      return;
    }
    if (
      validSelection() &&
      node.current &&
      insertEditablePlainText(node.current, normalized)
    )
      commitInput();
  }
  return createElement(
    tag,
    // eslint-disable-next-line react-hooks/refs -- DOM callbacks access mutable edit state only when their events fire.
    {
      ...props,
      ref: (root: HTMLElement | null) => {
        node.current = root;
        editing.registerBlock(
          block,
          root,
          (selection) => {
            if (getActiveEditorView()?.state.doc.toString() !== editing.renderedSource)
              return;
            pending.current = null;
            projection.current = block;
            expected.current = editing.renderedSource;
            focused.current = true;
            failedHandoff.current = false;
            claimTarget();
            selected.current = root ? editableDomSelection(root) : null;
            const offsets = locatePreviewSourceSelection(block, selection);
            const view = getActiveEditorView();
            if (offsets?.afterSyntax && root && view) {
              pending.current = {
                block: previewEndProjection(block),
                domStart: offsets.from,
                domText: editableDomText(root),
                view,
                blankGap: false,
              };
            } else if (offsets?.beforeSyntax && root && view) {
              const prefix = previewTokenPrefixProjection(block, offsets.from);
              if (prefix)
                pending.current = {
                  block: prefix.block,
                  domStart: prefix.start,
                  domText: editableDomText(root),
                  view,
                  blankGap: false,
                };
            }
          },
          (source) =>
            committedSource.current === source &&
            root !== null &&
            editableDomText(root) === block.text,
        );
      },
      contentEditable: !editing.readOnly,
      suppressContentEditableWarning: true,
      role: "textbox",
      "aria-label": editing.blockLabel,
      "aria-multiline": currentMultiline(block),
      "aria-readonly": editing.readOnly,
      "data-preview-editable": "true",
      "data-preview-tail": block.synthetic ? "true" : undefined,
      tabIndex: editing.readOnly ? undefined : 0,
      onFocus: () => activate(),
      onBlur: (event: React.FocusEvent<HTMLElement>) => {
        const toolbar =
          event.relatedTarget instanceof Element &&
          event.relatedTarget.closest(".toolbar__format");
        if (pending.current && !toolbar) {
          needsReconciliation.current = true;
          pending.current = null;
          editing.onCancelSelection?.();
          if (target.current) clearPreviewEditingTarget(target.current);
        }
        selected.current = node.current
          ? (editableDomSelection(node.current) ?? selected.current)
          : selected.current;
        if (block.synthetic && !composing.current)
          setTimeout(() => {
            if (document.activeElement === node.current || composing.current) return;
            focused.current = false;
            editing.onSyntheticActivity?.(null);
            setRenderEpoch((value) => value + 1);
          }, 0);
      },
      onMouseUp: () => activate(true),
      onKeyUp: (event: React.KeyboardEvent<HTMLElement>) => {
        if (
          ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(
            event.key,
          )
        )
          activate(true);
        if (node.current)
          selected.current = editableDomSelection(node.current) ?? selected.current;
      },
      onClick: (event: React.MouseEvent<HTMLElement>) => {
        event.stopPropagation();
      },
      onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
        if (
          (event.target as Element).closest("a") &&
          !event.metaKey &&
          !event.ctrlKey
        ) {
          event.preventDefault();
        }
      },
      onBeforeInput: (event: React.FormEvent<HTMLElement>) => {
        const input = event.nativeEvent as InputEvent;
        const inputType = input.inputType ?? "insertText";
        if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
          event.preventDefault();
          paragraphBreak();
          return;
        }
        if (
          inputType.startsWith("format") ||
          inputType === "insertFromDrop" ||
          inputType === "insertFromPaste"
        ) {
          event.preventDefault();
          return;
        }
        const deleting =
          inputType === "deleteContentBackward"
            ? "backward"
            : inputType === "deleteContentForward"
              ? "forward"
              : undefined;
        if (!validSelection(deleting)) event.preventDefault();
      },
      onInput: commitInput,
      onCompositionStart: () => {
        composing.current = true;
        editing.onCompositionActivity?.(true);
      },
      onCompositionEnd: () => {
        commitInput();
        composing.current = false;
        refreshMovedSelection();
        if (
          pending.current &&
          getActiveEditorView()?.state.doc.toString() === editing.renderedSource
        ) {
          setDisplay({ children, source: editing.renderedSource });
          setRenderEpoch((value) => value + 1);
        }
        editing.onCompositionActivity?.(false);
      },
      onPaste: (event: React.ClipboardEvent<HTMLElement>) => {
        event.preventDefault();
        plainIngress(event.clipboardData.getData("text/plain"));
      },
      onDrop: (event: React.DragEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const text = event.dataTransfer.getData("text/plain");
        if (!text || event.dataTransfer.files.length) {
          refuse();
          return;
        }
        plainIngress(text);
      },
      onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          paragraphBreak();
          return;
        }
        if (event.key === "Backspace" || event.key === "Delete") {
          if (!validSelection(event.key === "Backspace" ? "backward" : "forward"))
            event.preventDefault();
        }
        if ((event.metaKey || event.ctrlKey) && !event.altKey) {
          const key = /^Key[BIZY]$/.test(event.code)
            ? event.code.slice(3).toLowerCase()
            : event.key.toLowerCase();
          if (key === "b" || key === "i") {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat)
              applyFormatViaActiveEditor(key === "b" ? "bold" : "italic");
          }
          if (key === "z" || key === "y") {
            event.preventDefault();
            event.stopPropagation();
            if (event.shiftKey || key === "y") applyRedoViaActiveEditor();
            else applyUndoViaActiveEditor();
          }
        }
      },
    },
    <span key={renderEpoch} ref={contentNode}>
      {display.children}
    </span>,
  );
}
/** Native WebKit needs an actual empty line to receive keyboard text. */
function reconcileEmptySurface(
  root: HTMLElement | null,
  trusted: HTMLSpanElement | null,
  synthetic: boolean | undefined,
) {
  if (!synthetic || !root || !trusted || !root.contains(trusted)) return;
  const empty = editableDomText(root) === "";
  root.toggleAttribute("data-preview-empty", empty);
  if (empty && !trusted.querySelector("br")) {
    // This browser caret scaffold is not React content or authored Markdown.
    const filler = document.createElement("br");
    filler.setAttribute("data-preview-caret-filler", "true");
    trusted.append(filler);
  } else if (!empty) {
    for (const filler of trusted.querySelectorAll("[data-preview-caret-filler]"))
      filler.remove();
  }
}
/** Keep React's trusted container, discard native nodes it does not own. */
function restoreTrustedContainer(
  root: HTMLElement | null,
  trusted: HTMLSpanElement | null,
): boolean {
  if (
    !root ||
    !trusted ||
    (root.childNodes.length === 1 && root.firstChild === trusted)
  )
    return false;
  root.replaceChildren(trusted);
  return true;
}
/** Retain the native input owner while the async preview builds its destination. */
function insertProvisionalLines(root: HTMLElement, lines: readonly string[]) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !editableDomSelection(root)) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const fragment = document.createDocumentFragment();
  let last: Text | undefined;
  for (const [index, line] of lines.entries()) {
    if (index) fragment.append(document.createElement("br"));
    last = document.createTextNode(line);
    fragment.append(last);
  }
  range.insertNode(fragment);
  if (!last) return;
  range.setStart(last, last.length);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}
function currentMultiline(block: EditableProjection): boolean {
  return block.kind !== "tableCell";
}
