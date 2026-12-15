export const EDITOR_FIND_FOCUS_EVENT = "editor-find-focus";

/** Request Find on the active document's visible surface. */
export function requestEditorFindFocus(): void {
  window.dispatchEvent(new CustomEvent(EDITOR_FIND_FOCUS_EVENT));
}
