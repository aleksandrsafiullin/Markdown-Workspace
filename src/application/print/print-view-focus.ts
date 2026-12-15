export const PRINT_VIEW_FOCUS_EVENT = "print-view-focus";

export function requestPrintViewFocus(): void {
  window.dispatchEvent(new CustomEvent(PRINT_VIEW_FOCUS_EVENT));
}
