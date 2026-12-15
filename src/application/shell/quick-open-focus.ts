export const QUICK_OPEN_FOCUS_EVENT = "quick-open-focus";

export function requestQuickOpenFocus(): void {
  window.dispatchEvent(new CustomEvent(QUICK_OPEN_FOCUS_EVENT));
}
