export const SEARCH_PANEL_FOCUS_EVENT = "search-panel-focus";

export function requestSearchPanelFocus(): void {
  window.dispatchEvent(new CustomEvent(SEARCH_PANEL_FOCUS_EVENT));
}
