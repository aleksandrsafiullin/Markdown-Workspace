import { beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { COMMAND_IDS } from "./command-ids";
import { CommandRegistry } from "./command-registry";

describe("CommandRegistry", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  it("rejects duplicate command registration", () => {
    const registry = new CommandRegistry();
    registry.register({
      id: COMMAND_IDS.FILE_NEW,
      label: "New",
      category: "file",
      shortcuts: ["Mod+N"],
      enabled: false,
    });
    expect(() =>
      registry.register({
        id: COMMAND_IDS.FILE_NEW,
        label: "New",
        category: "file",
        shortcuts: ["Mod+N"],
        enabled: false,
      }),
    ).toThrow(/already registered/);
  });

  it("reports unavailable commands with disabledReason", async () => {
    const messages: string[] = [];
    const registry = new CommandRegistry({
      onUnavailable: (message) => messages.push(message),
    });
    registry.register({
      id: COMMAND_IDS.FILE_OPEN,
      label: "Open",
      category: "file",
      shortcuts: ["Mod+O"],
      enabled: false,
      disabledReason: "No active document",
    });
    const executed = await registry.execute(COMMAND_IDS.FILE_OPEN);
    expect(executed).toBe(false);
    expect(messages).toContain("No active document");
  });

  it("wraps bare label with unavailable template when disabledReason is missing", async () => {
    const messages: string[] = [];
    const registry = new CommandRegistry({
      onUnavailable: (message) => messages.push(message),
    });
    registry.register({
      id: COMMAND_IDS.HELP_ABOUT,
      label: "About",
      category: "help",
      shortcuts: [],
      enabled: false,
    });
    await registry.execute(COMMAND_IDS.HELP_ABOUT);
    expect(messages).toContain("About is not yet available.");
  });

  it("surfaces disabledReason exactly without unavailable template wrapping", async () => {
    const messages: string[] = [];
    const registry = new CommandRegistry({
      onUnavailable: (message) => messages.push(message),
    });
    registry.register({
      id: COMMAND_IDS.FILE_SAVE,
      label: "Save",
      category: "file",
      shortcuts: ["Mod+S"],
      enabled: false,
      disabledReason: "No active document",
    });
    await registry.execute(COMMAND_IDS.FILE_SAVE);
    expect(messages).toEqual(["No active document"]);
    expect(messages[0]).not.toMatch(/is not yet available/);
  });

  it("keeps command ids unique across defaults", () => {
    const ids = Object.values(COMMAND_IDS);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("surfaces handler throws via notifyInvokeError and returns false", async () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    const registry = new CommandRegistry();
    registry.register({
      id: COMMAND_IDS.FILE_OPEN,
      label: "Open",
      category: "file",
      shortcuts: ["Mod+O"],
      enabled: true,
      handler: async () => {
        throw new Error("dialog boom");
      },
    });

    await expect(registry.execute(COMMAND_IDS.FILE_OPEN)).resolves.toBe(false);
    expect(events).toEqual([i18n.t("errors.fileOperationFailed")]);
    window.removeEventListener("workspace-error", listener);
  });

  it("updates enabled state via setEnabled and clears reason", async () => {
    const messages: string[] = [];
    const registry = new CommandRegistry({
      onUnavailable: (message) => messages.push(message),
    });
    const handler = vi.fn();
    registry.register({
      id: COMMAND_IDS.NAVIGATE_BACK,
      label: "Back",
      category: "navigate",
      shortcuts: [],
      enabled: false,
      disabledReason: "Nothing to go back to",
      handler,
    });
    expect(await registry.execute(COMMAND_IDS.NAVIGATE_BACK)).toBe(false);
    expect(handler).not.toHaveBeenCalled();

    registry.setEnabled(COMMAND_IDS.NAVIGATE_BACK, true);
    expect(registry.get(COMMAND_IDS.NAVIGATE_BACK)?.disabledReason).toBeUndefined();
    expect(registry.isEnabled(COMMAND_IDS.NAVIGATE_BACK)).toBe(true);
    expect(await registry.execute(COMMAND_IDS.NAVIGATE_BACK)).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it("notifies subscribers on register and setEnabled", () => {
    const registry = new CommandRegistry();
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(listener);

    registry.register({
      id: COMMAND_IDS.FILE_NEW,
      label: "New",
      category: "file",
      shortcuts: [],
      enabled: true,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    registry.setEnabled(COMMAND_IDS.FILE_NEW, false, "disabled");
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    registry.setEnabled(COMMAND_IDS.FILE_NEW, true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("stores category and shortcuts metadata", () => {
    const registry = new CommandRegistry();
    registry.register({
      id: COMMAND_IDS.COMMAND_PALETTE,
      label: "Command Palette",
      category: "app",
      shortcuts: ["Mod+Shift+P"],
      enabled: true,
    });
    const command = registry.get(COMMAND_IDS.COMMAND_PALETTE);
    expect(command?.category).toBe("app");
    expect(command?.shortcuts).toEqual(["Mod+Shift+P"]);
  });
});
