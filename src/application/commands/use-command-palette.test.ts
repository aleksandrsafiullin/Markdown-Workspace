import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { COMMAND_IDS } from "./command-ids";
import { CommandRegistry, resetCommandRegistryForTests } from "./command-registry";
import { useCommandPalette } from "./use-command-palette";

describe("useCommandPalette", () => {
  beforeEach(() => {
    resetCommandRegistryForTests();
  });

  afterEach(() => {
    resetCommandPaletteCleanup();
    resetCommandRegistryForTests();
  });

  function resetCommandPaletteCleanup() {
    // no-op placeholder for clarity
  }

  it("ranks and executes enabled commands; surfaces disabled via registry", async () => {
    const unavailable = vi.fn();
    const registry = new CommandRegistry({ onUnavailable: unavailable });
    const handler = vi.fn();
    registry.register({
      id: COMMAND_IDS.FILE_SAVE,
      label: "Save",
      category: "file",
      shortcuts: ["Mod+S"],
      enabled: true,
      handler,
    });
    registry.register({
      id: COMMAND_IDS.EDIT_FIND,
      label: "Find",
      category: "edit",
      shortcuts: ["Mod+F"],
      enabled: false,
      disabledReason: "Coming in a later update",
    });
    registry.register({
      id: COMMAND_IDS.COMMAND_PALETTE,
      label: "Command Palette",
      category: "app",
      shortcuts: ["Mod+Shift+P"],
      enabled: true,
      handler: () => undefined,
    });

    const { result } = renderHook(() => useCommandPalette(registry));

    act(() => {
      result.current.open();
    });
    expect(result.current.isOpen).toBe(true);
    expect(
      result.current.results.some(
        (item) => item.entry.id === COMMAND_IDS.COMMAND_PALETTE,
      ),
    ).toBe(false);

    act(() => {
      result.current.setQuery("Find");
    });
    expect(result.current.results[0]?.entry.id).toBe(COMMAND_IDS.EDIT_FIND);

    await act(async () => {
      await result.current.executeFocused();
    });
    expect(unavailable).toHaveBeenCalledWith("Coming in a later update");
    expect(result.current.isOpen).toBe(true);

    act(() => {
      result.current.setQuery("Save");
    });
    await act(async () => {
      await result.current.executeFocused();
    });
    expect(handler).toHaveBeenCalled();
    expect(result.current.isOpen).toBe(false);
  });
});
