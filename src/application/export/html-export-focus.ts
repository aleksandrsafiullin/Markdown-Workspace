export const HTML_EXPORT_FOCUS_EVENT = "html-export-focus";

export function requestHtmlExportFocus(): void {
  window.dispatchEvent(new CustomEvent(HTML_EXPORT_FOCUS_EVENT));
}
