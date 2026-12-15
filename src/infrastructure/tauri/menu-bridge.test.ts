import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCommandRegistry } from "../../application/commands/command-registry";
import { i18n, initI18n } from "../localization/init-i18n";
import { logger } from "../logging/logger";
import { setupMenuBridge } from "./menu-bridge";

const { isTauri, invoke, listen, unlisten, stopSync } = vi.hoisted(() => ({
  isTauri: vi.fn(),
  invoke: vi.fn(),
  listen: vi.fn(),
  unlisten: vi.fn(),
  stopSync: vi.fn(),
}));

vi.mock("./is-tauri", () => ({ isTauri }));
vi.mock("./invoke", () => ({ invokeCommand: invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("./menu-enablement", () => ({ setupMenuEnablementSync: () => stopSync }));

describe("native menu localization", () => {
  let cleanup: (() => void) | undefined;

  beforeEach(async () => {
    vi.clearAllMocks();
    invoke.mockResolvedValue(undefined);
    listen.mockResolvedValue(unlisten);
    isTauri.mockReturnValue(true);
    await initI18n("ru");
  });

  afterEach(async () => {
    cleanup?.();
    cleanup = undefined;
    vi.restoreAllMocks();
    await initI18n("en");
  });

  it("sends only locale codes at startup and on changes, then removes its listeners", async () => {
    cleanup = await setupMenuBridge();
    expect(invoke).toHaveBeenCalledExactlyOnceWith("menu_set_locale", { locale: "ru" });
    await i18n.changeLanguage("ru");
    await i18n.changeLanguage("ar");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenLastCalledWith("menu_set_locale", { locale: "ar" });
    cleanup();
    cleanup = undefined;
    await i18n.changeLanguage("en");
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(stopSync).toHaveBeenCalledOnce();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("keeps the user's final language when a previous update is still in progress", async () => {
    cleanup = await setupMenuBridge();
    let finish: (() => void) | undefined;
    invoke.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    await i18n.changeLanguage("en");
    await i18n.changeLanguage("fr");
    expect(invoke).toHaveBeenCalledTimes(2);
    finish?.();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    expect(invoke).toHaveBeenLastCalledWith("menu_set_locale", { locale: "fr" });
  });

  it("keeps a single command handler for the preview gutter across language changes", async () => {
    const execute = vi.spyOn(getCommandRegistry(), "execute").mockResolvedValue(true);
    cleanup = await setupMenuBridge();
    await i18n.changeLanguage("es");
    await i18n.changeLanguage("zh");
    expect(listen).toHaveBeenCalledExactlyOnceWith(
      "menu://action",
      expect.any(Function),
    );
    const onMenu = listen.mock.calls[0][1] as (event: {
      payload: string;
    }) => Promise<void>;
    await onMenu({ payload: "preview.toggleLineNumbers" });
    expect(execute).toHaveBeenCalledExactlyOnceWith("preview.toggleLineNumbers");
  });

  it("allows a retry if a native language update fails", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    invoke.mockRejectedValueOnce(new Error("menu not ready"));
    cleanup = await setupMenuBridge();
    expect(warn).toHaveBeenCalledOnce();
    await i18n.changeLanguage("ru");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  });

  it("does not touch the OS menu in browser mode", async () => {
    isTauri.mockReturnValue(false);
    cleanup = await setupMenuBridge();
    await i18n.changeLanguage("ar");
    expect(invoke).not.toHaveBeenCalled();
  });
});
