import { describe, expect, it } from "vitest";
import { formatShortcut, isApplePlatform } from "./format-shortcut";

describe("formatShortcut", () => {
  it("uses Mac glyphs on Apple platforms", () => {
    expect(formatShortcut("Mod+Shift+P", "MacIntel")).toBe("⌘⇧P");
    expect(formatShortcut("Mod+S", "MacIntel")).toBe("⌘S");
    expect(isApplePlatform("MacIntel")).toBe(true);
  });

  it("uses Ctrl labels elsewhere", () => {
    expect(formatShortcut("Mod+Shift+P", "Win32")).toBe("Ctrl+Shift+P");
    expect(formatShortcut("Mod+S", "Win32")).toBe("Ctrl+S");
    expect(isApplePlatform("Win32")).toBe(false);
  });
});
