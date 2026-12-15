export const HELP_DOCUMENTATION_FOCUS_EVENT = "help-documentation-focus";

export function requestHelpDocumentationFocus(): void {
  window.dispatchEvent(new CustomEvent(HELP_DOCUMENTATION_FOCUS_EVENT));
}
