export const SIDEBAR_TOGGLE_EVENT = "shell-sidebar-toggle";

export function requestSidebarToggle(): void {
  window.dispatchEvent(new CustomEvent(SIDEBAR_TOGGLE_EVENT));
}
