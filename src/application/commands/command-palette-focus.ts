export const COMMAND_PALETTE_FOCUS_EVENT = "command-palette-focus";

export function requestCommandPaletteFocus(): void {
  window.dispatchEvent(new CustomEvent(COMMAND_PALETTE_FOCUS_EVENT));
}
