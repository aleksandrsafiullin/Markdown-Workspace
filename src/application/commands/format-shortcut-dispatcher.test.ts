import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_IDS } from "./command-ids";
import { getCommandRegistry, resetCommandRegistryForTests } from "./command-registry";
import {
  buildFormatShortcutBindings,
  eventMatchesModChord,
  getDispatchableFormatShortcut,
  isNonEditorTextField,
  parseModShortcut,
  tryDispatchFormatShortcut,
} from "./format-shortcut-dispatcher";
import { registerDefaultCommands } from "./register-default-commands";
import { initI18n } from "../../infrastructure/localization/init-i18n";

describe("format-shortcut-dispatcher", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
  });

  afterEach(() => {
    resetCommandRegistryForTests();
    vi.restoreAllMocks();
  });

  it("parses Mod+ chords including Shift/Alt and punctuation", () => {
    expect(parseModShortcut("Mod+Shift+B")).toEqual({
      requireMod: true,
      shift: true,
      alt: false,
      keyToken: "b",
    });
    expect(parseModShortcut("Mod+Alt+1")).toEqual({
      requireMod: true,
      shift: false,
      alt: true,
      keyToken: "1",
    });
    expect(parseModShortcut("Mod+Shift+.")).toEqual({
      requireMod: true,
      shift: true,
      alt: false,
      keyToken: ".",
    });
    expect(parseModShortcut("")).toBeNull();
    expect(parseModShortcut("Shift+B")).toBeNull();
  });

  it("matches shifted digit/period via event.code when key remaps", () => {
    const chord = parseModShortcut("Mod+Shift+7");
    expect(chord).not.toBeNull();
    const event = new KeyboardEvent("keydown", {
      key: "&",
      code: "Digit7",
      metaKey: true,
      shiftKey: true,
    });
    expect(eventMatchesModChord(event, chord!)).toBe(true);
  });

  it("builds bindings only for format.* commands with a primary shortcut", () => {
    registerDefaultCommands({ onUnavailable: () => undefined });
    const bindings = buildFormatShortcutBindings(getCommandRegistry());
    expect(bindings.some((b) => b.commandId === COMMAND_IDS.FORMAT_BOLD)).toBe(true);
    expect(bindings.some((b) => b.commandId === COMMAND_IDS.FORMAT_TABLE)).toBe(false);
    expect(bindings.every((b) => b.commandId.startsWith("format."))).toBe(true);
  });

  it.each([true, false])(
    "executes bold via registry.execute with shift=%s",
    async (shift) => {
      const registry = registerDefaultCommands({
        onUnavailable: () => undefined,
      });
      registry.setEnabled(COMMAND_IDS.FORMAT_BOLD, true);
      const executeSpy = vi.spyOn(registry, "execute");
      const event = new KeyboardEvent("keydown", {
        key: "b",
        code: "KeyB",
        metaKey: true,
        shiftKey: shift,
        bubbles: true,
        cancelable: true,
      });
      const preventSpy = vi.spyOn(event, "preventDefault");

      expect(tryDispatchFormatShortcut({ registry, event })).toBe(true);
      expect(preventSpy).toHaveBeenCalled();
      expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_BOLD);
    },
  );

  it("does not execute or steal keys when format command is disabled", () => {
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
    });
    expect(registry.isEnabled(COMMAND_IDS.FORMAT_BOLD)).toBe(false);
    const executeSpy = vi.spyOn(registry, "execute");
    const event = new KeyboardEvent("keydown", {
      key: "b",
      code: "KeyB",
      metaKey: true,
      shiftKey: true,
      cancelable: true,
    });
    const preventSpy = vi.spyOn(event, "preventDefault");

    expect(tryDispatchFormatShortcut({ registry, event })).toBe(false);
    expect(preventSpy).not.toHaveBeenCalled();
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it("ignores format chords when focus is in input/textarea", () => {
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
    });
    registry.setEnabled(COMMAND_IDS.FORMAT_LINK, true);
    const executeSpy = vi.spyOn(registry, "execute");
    const input = document.createElement("input");
    document.body.appendChild(input);
    try {
      const event = new KeyboardEvent("keydown", {
        key: "k",
        code: "KeyK",
        metaKey: true,
        cancelable: true,
        bubbles: true,
      });
      Object.defineProperty(event, "target", { value: input });
      expect(isNonEditorTextField(input)).toBe(true);
      expect(tryDispatchFormatShortcut({ registry, event })).toBe(false);
      expect(executeSpy).not.toHaveBeenCalled();
    } finally {
      input.remove();
    }
  });

  it("exposes tooltip shortcuts only for dispatcher-backed format chords", () => {
    const registry = registerDefaultCommands({
      onUnavailable: () => undefined,
    });
    expect(getDispatchableFormatShortcut(registry, COMMAND_IDS.FORMAT_BOLD)).toBe(
      "Mod+B",
    );
    expect(
      getDispatchableFormatShortcut(registry, COMMAND_IDS.FORMAT_TABLE),
    ).toBeUndefined();
    expect(
      getDispatchableFormatShortcut(registry, COMMAND_IDS.FILE_SAVE),
    ).toBeUndefined();
  });
});
