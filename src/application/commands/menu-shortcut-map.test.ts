import { describe, expect, it } from "vitest";
import { EXPECTED_MENU_ACCEL_BINDINGS, modShortcutToMuda } from "./menu-shortcut-map";
import { COMMAND_IDS } from "./command-ids";

describe("modShortcutToMuda", () => {
  it("maps Mod/Alt/Shift and comma", () => {
    expect(modShortcutToMuda("Mod+P")).toBe("CmdOrCtrl+P");
    expect(modShortcutToMuda("Mod+Shift+P")).toBe("CmdOrCtrl+Shift+P");
    expect(modShortcutToMuda("Mod+Alt+P")).toBe("CmdOrCtrl+Alt+P");
    expect(modShortcutToMuda("Mod+,")).toBe("CmdOrCtrl+Comma");
    expect(modShortcutToMuda("Mod+1")).toBe("CmdOrCtrl+1");
    expect(modShortcutToMuda("Mod+[")).toBe("CmdOrCtrl+[");
  });

  it("converts every expected menu binding without drift", () => {
    for (const binding of EXPECTED_MENU_ACCEL_BINDINGS) {
      expect(
        modShortcutToMuda(binding.modShortcut),
        `${binding.id} ${binding.modShortcut}`,
      ).toBe(binding.muda);
    }
  });

  it("locks P-family collision chords", () => {
    const byId = new Map(EXPECTED_MENU_ACCEL_BINDINGS.map((b) => [b.id, b] as const));
    expect(byId.get(COMMAND_IDS.QUICK_OPEN)?.modShortcut).toBe("Mod+P");
    expect(byId.get(COMMAND_IDS.COMMAND_PALETTE)?.modShortcut).toBe("Mod+Shift+P");
    expect(byId.get(COMMAND_IDS.FILE_PRINT)?.modShortcut).toBe("Mod+Alt+P");
  });
});
