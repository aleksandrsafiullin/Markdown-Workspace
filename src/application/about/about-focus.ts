export const ABOUT_FOCUS_EVENT = "about-focus";

export function requestAboutFocus(): void {
  window.dispatchEvent(new CustomEvent(ABOUT_FOCUS_EVENT));
}
