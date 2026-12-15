import { redo, undo } from "@codemirror/commands";
import { minimalTextChange } from "../../domain/preview/editable-projection";
import { EditorSelection, type ChangeSet, type Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  applyFormatting,
  type FormattingAction,
  type TextSelection,
} from "../../domain/editor/formatting";

/** Module-level active CodeMirror view for format commands (no React). */
let activeEditorView: EditorView | null = null;
export interface PreviewEditingTarget {
  /** Must revalidate the rendered selection against the current canonical document. */
  readonly prepare: (action: FormattingAction, repeat?: TextSelection) => boolean;
  readonly appendPrefix?: () => string;
  readonly newParagraph?: string;
  readonly restore: (selection: { from: number; to: number }) => void;
  readonly restoreWhenRendered?: (selection: TextSelection) => void;
}
let previewEditingTarget: PreviewEditingTarget | null = null;
// A table, rule or footnote can replace selected text entirely. Only the exact
// unchanged result of the last command can safely be toggled back to that text.
// Keep one inverse patch, never a second copy of the document or undo stack.
let lastFormat: {
  action: FormattingAction;
  doc: Text;
  selection: EditorSelection;
  inverse: ChangeSet;
  original: EditorSelection;
  restoreWhenRendered?: (selection: TextSelection) => void;
} | null = null;
export function setPreviewEditingTarget(target: PreviewEditingTarget | null): void {
  previewEditingTarget = target;
  if (!target && lastFormat) lastFormat.restoreWhenRendered = undefined;
}
export function clearPreviewEditingTarget(target: PreviewEditingTarget): void {
  if (previewEditingTarget === target) previewEditingTarget = null;
}
/** Guarded synchronous transaction: the mounted editor owns buffer, save and history. */
export function applyPreviewSourcePatch(
  expected: string,
  from: number,
  to: number,
  insert: string,
): boolean {
  const view = activeEditorView;
  if (
    !view ||
    view.state.readOnly ||
    view.state.doc.toString() !== expected ||
    from < 0 ||
    to < from ||
    to > expected.length
  )
    return false;
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    userEvent: "input.preview",
  });
  return true;
}

/** Injected by command enablement sync — must not import that module from here. */
type CommandEnablementRefresh = () => void;
let commandEnablementRefresh: CommandEnablementRefresh | null = null;

export function setCommandEnablementRefresh(fn: CommandEnablementRefresh | null): void {
  commandEnablementRefresh = fn;
}

function notifyCommandEnablementRefresh(): void {
  commandEnablementRefresh?.();
}

export function setActiveEditorView(view: EditorView): void {
  if (view !== activeEditorView) {
    lastFormat = null;
    previewEditingTarget = null;
  }
  activeEditorView = view;
  notifyCommandEnablementRefresh();
}

/** Clear the active view. If `view` is provided, only clears when it matches. */
export function clearActiveEditorView(view?: EditorView | null): void {
  if (view == null || activeEditorView === view) {
    activeEditorView = null;
    previewEditingTarget = null;
    lastFormat = null;
    notifyCommandEnablementRefresh();
  }
}

export function getActiveEditorView(): EditorView | null {
  return activeEditorView;
}

/** Apply CM history undo on the active view. @returns false if no view or undo was a no-op. */
export function applyUndoViaActiveEditor(): boolean {
  const view = activeEditorView;
  if (!view) {
    return false;
  }
  if (view.state.readOnly) return false;
  lastFormat = null;
  const target = previewEditingTarget;
  const changed = undo(view);
  if (changed) target?.restore(view.state.selection.main);
  return changed;
}

/** Apply CM history redo on the active view. @returns false if no view or redo was a no-op. */
export function applyRedoViaActiveEditor(): boolean {
  const view = activeEditorView;
  if (!view) {
    return false;
  }
  if (view.state.readOnly) return false;
  lastFormat = null;
  const target = previewEditingTarget;
  const changed = redo(view);
  if (changed) target?.restore(view.state.selection.main);
  return changed;
}

/**
 * Apply a formatting action to the active editor's main selection.
 * Single `view.dispatch` with text + selection; store sync via CM updateListener → onChange.
 * @returns true if applied; false if no view is registered (no-op).
 */
export function applyFormatViaActiveEditor(action: FormattingAction): boolean {
  const view = activeEditorView;
  if (!view) {
    return false;
  }

  if (view.state.readOnly) return false;
  const target = previewEditingTarget;
  const repeat =
    lastFormat?.action === action && view.state.doc === lastFormat.doc
      ? lastFormat.selection.main
      : undefined;
  if (target && !target.prepare(action, repeat)) return false;
  const state = view.state;
  const undoFormat = lastFormat;
  lastFormat = null;
  if (
    undoFormat?.action === action &&
    state.doc === undoFormat.doc &&
    state.selection.eq(undoFormat.selection)
  ) {
    view.dispatch({
      changes: undoFormat.inverse,
      selection: undoFormat.original,
      userEvent: "input.format",
    });
    // A formula or fence may have unmounted its old editable block entirely.
    (target?.restore ?? undoFormat.restoreWhenRendered)?.(undoFormat.original.main);
    return true;
  }
  const doc = state.doc.toString();
  const { from, to } = state.selection.main;
  const prefix = target?.appendPrefix?.() ?? "";
  const source = doc + prefix;
  const start = from + prefix.length;
  // Empty blockquotes have no editable renderer node and empty tasks render
  // literally as [ ]. Give blank blocks a selected label, ready to overtype.
  const emptyLine =
    (!start || source[start - 1] === "\n") &&
    (start === source.length || source[start] === "\n");
  const placeholder =
    from === to &&
    ((emptyLine &&
      (action.endsWith("List") ||
        action.startsWith("heading") ||
        action === "blockquote")) ||
      action.startsWith("alert"))
      ? (target?.newParagraph ?? "")
      : "";
  const result = applyFormatting(
    placeholder ? source.slice(0, start) + placeholder + source.slice(start) : source,
    { from: start, to: to + prefix.length + placeholder.length },
    action,
  );
  const changes = state.changes(minimalTextChange(doc, result.text));
  view.dispatch({
    changes,
    selection: EditorSelection.single(result.selection.from, result.selection.to),
    userEvent: "input.format",
  });
  lastFormat = {
    action,
    doc: view.state.doc,
    selection: view.state.selection,
    inverse: changes.invert(state.doc),
    original: state.selection,
    restoreWhenRendered: target?.restoreWhenRendered,
  };
  target?.restore(result.selection);

  return true;
}
