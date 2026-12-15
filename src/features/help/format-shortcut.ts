import { formatShortcut as formatPlatformShortcut } from "../../domain/help/format-shortcut";
export { isApplePlatform } from "../../domain/help/format-shortcut";

export function formatShortcut(shortcut: string, platform?: string): string {
  const chord = formatPlatformShortcut(shortcut, platform);
  return typeof document !== "undefined" && document.documentElement.dir === "rtl"
    ? `\u2066${chord}\u2069`
    : chord;
}
