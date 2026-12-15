import type { EditorView } from "@codemirror/view";

/**
 * True when the CM view is no longer safe to dispatch into after an async
 * image write (destroyed, replaced, or document switched).
 */
export function isStaleImageInsertTarget(
  view: EditorView,
  activeView: EditorView | null,
  captureDocumentId: string,
  activeDocumentId: string,
): boolean {
  // CodeMirror marks views with a private `destroyed` flag after destroy().
  const destroyedFlag = (view as unknown as { destroyed?: boolean }).destroyed;
  if (destroyedFlag === true) {
    return true;
  }
  if (activeView !== view) {
    return true;
  }
  if (captureDocumentId !== activeDocumentId) {
    return true;
  }
  return false;
}
