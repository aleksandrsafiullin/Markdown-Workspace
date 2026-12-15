/** Platform-aware display for registry shortcut chords (`Mod+S` → ⌘S / Ctrl+S). */
export function formatShortcut(
  shortcut: string,
  platform: string = typeof navigator !== "undefined" ? navigator.platform : "",
): string {
  const isMac = /Mac|iPhone|iPad|iPod/i.test(platform);
  return shortcut
    .replace(/Mod/g, isMac ? "⌘" : "Ctrl")
    .replace(/Shift/g, isMac ? "⇧" : "Shift")
    .replace(/Alt/g, isMac ? "⌥" : "Alt")
    .replace(/\+/g, isMac ? "" : "+");
}

export function isApplePlatform(
  platform: string = typeof navigator !== "undefined" ? navigator.platform : "",
): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}
