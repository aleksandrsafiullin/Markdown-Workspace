import { isolateHistory } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import {
  extractLinkCandidates,
  mergeLinkDiagnostics,
} from "../../domain/diagnostics/link-diagnostics";
import {
  applyConfirmedFix,
  positionToOffset,
} from "../../domain/diagnostics/fix-proposals";
import { analyzeStructureDiagnostics } from "../../domain/diagnostics/structure-diagnostics";
import type { Diagnostic, FixProposal, TextEdit } from "../../domain/diagnostics/types";
import { getActiveEditorView } from "./editor-format-bridge";

function editIdentity(a: TextEdit, b: TextEdit): boolean {
  return (
    a.newText.replace(/\r\n/g, "\n") === b.newText.replace(/\r\n/g, "\n") &&
    a.range.start.line === b.range.start.line &&
    a.range.start.column === b.range.start.column &&
    a.range.end.line === b.range.end.line &&
    a.range.end.column === b.range.end.column
  );
}

/**
 * Caret offset after applying autofix edits — end of the applied insert
 * (document-last edit), not EOF of the whole buffer.
 */
export function caretOffsetAfterAutofix(text: string, proposal: FixProposal): number {
  const edits = proposal.edits;
  if (edits.length === 0) {
    return text.length;
  }

  if (edits.length === 1) {
    const edit = edits[0]!;
    const start = positionToOffset(text, edit.range.start);
    const end = positionToOffset(text, edit.range.end);
    const from = Math.min(start, end);
    return from + edit.newText.length;
  }

  let lastEdit = edits[0]!;
  let lastStart = positionToOffset(text, lastEdit.range.start);
  for (const edit of edits) {
    const start = positionToOffset(text, edit.range.start);
    if (start >= lastStart) {
      lastEdit = edit;
      lastStart = start;
    }
  }

  const ordered = [...edits].sort((a, b) => {
    const aStart = positionToOffset(text, a.range.start);
    const bStart = positionToOffset(text, b.range.start);
    return bStart - aStart;
  });

  let result = text;
  let caret = text.length;
  for (const edit of ordered) {
    const start = positionToOffset(result, edit.range.start);
    const end = positionToOffset(result, edit.range.end);
    const from = Math.min(start, end);
    const to = Math.max(start, end);
    result = result.slice(0, from) + edit.newText + result.slice(to);
    if (editIdentity(edit, lastEdit)) {
      caret = from + edit.newText.length;
    }
  }
  return caret;
}

/**
 * Recompute a confirmable fix against the live buffer.
 * Accepts autofix proposals, or suggest proposals with non-empty edits.
 * Never trusts `diagnostic.fix` edits from a prior scan (stale EOF closers double-append).
 */
export function resolveFreshAutofix(
  text: string,
  diagnostic: Diagnostic,
): FixProposal | null {
  let freshList: readonly Diagnostic[];
  if (diagnostic.category === "link") {
    const candidates = extractLinkCandidates({ text, documentPath: null });
    freshList = mergeLinkDiagnostics(candidates, [], text);
  } else if (
    diagnostic.category === "structure" ||
    diagnostic.category === "unclosed"
  ) {
    freshList = analyzeStructureDiagnostics(text);
  } else {
    return null;
  }

  const proposal = freshList.find((d) => d.id === diagnostic.id)?.fix;
  const confirmed = diagnostic.fix;
  if (
    !proposal ||
    !confirmed ||
    proposal.edits.length === 0 ||
    proposal.mode !== confirmed.mode ||
    proposal.edits.length !== confirmed.edits.length ||
    !proposal.edits.every((edit, index) => editIdentity(edit, confirmed.edits[index]!))
  )
    return null;
  return proposal;
}

/**
 * Apply a user-confirmed diagnostic fix through the active CodeMirror view
 * (same undo / dirty path as format commands). Returns false when no view,
 * no fresh confirmable fix, or the buffer is unchanged.
 */
export function applyDiagnosticAutofixViaActiveEditor(
  diagnostic: Diagnostic,
  expectedText?: string,
): boolean {
  const view = getActiveEditorView();
  if (!view || view.state.readOnly || view.composing) {
    return false;
  }

  const text = view.state.doc.toString();
  if (expectedText !== undefined && text !== expectedText.replace(/\r\n/g, "\n")) {
    return false;
  }
  const proposal = resolveFreshAutofix(text, diagnostic);
  if (!proposal) {
    return false;
  }

  const next = applyConfirmedFix(text, proposal);
  if (next === text) {
    return false;
  }

  const caret = caretOffsetAfterAutofix(text, proposal);
  view.dispatch({
    changes: proposal.edits.map((edit) => ({
      from: positionToOffset(text, edit.range.start),
      to: positionToOffset(text, edit.range.end),
      insert: edit.newText,
    })),
    selection: EditorSelection.cursor(Math.min(Math.max(caret, 0), next.length)),
    annotations: isolateHistory.of("full"),
    userEvent: "input.diagnostics",
  });
  return true;
}
