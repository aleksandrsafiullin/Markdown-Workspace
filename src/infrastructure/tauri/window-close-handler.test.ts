import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentService } from "../../application/documents/document-service";
import { logger } from "../logging/logger";

const isTauri = vi.fn();
const requestQuit = vi.fn();
const destroy = vi.fn();
const exit = vi.fn();
const unlisten = vi.fn();
const onCloseRequested = vi.fn();
const getCurrentWindow = vi.fn();
const preventDefault = vi.fn();

type CloseHandler = (event: { preventDefault: () => void }) => void | Promise<void>;

let closeHandler: CloseHandler | undefined;

vi.mock("./is-tauri", () => ({
  isTauri: () => isTauri(),
}));

vi.mock("../../application/documents/close-coordinator", () => ({
  closeCoordinator: {
    requestQuit: (...args: unknown[]) => requestQuit(...args),
  },
}));

vi.mock("../localization/init-i18n", () => ({
  i18n: { t: (key: string) => key },
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => getCurrentWindow(),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  exit: (...args: unknown[]) => exit(...args),
}));

import {
  setupWindowCloseHandler,
  terminateAfterQuitApproved,
} from "./window-close-handler";

const service = {} as DocumentService;
const expectedLabels = {
  title: "shell.closePrompt.title",
  unsavedMessage: "shell.closePrompt.unsaved",
  conflictMessage: "shell.closePrompt.conflict",
};

describe("window-close-handler", () => {
  let cleanup: (() => void) | undefined;
  let loggerError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    cleanup = undefined;
    closeHandler = undefined;
    isTauri.mockReset();
    requestQuit.mockReset();
    destroy.mockReset();
    exit.mockReset();
    unlisten.mockReset();
    onCloseRequested.mockReset();
    getCurrentWindow.mockReset();
    preventDefault.mockReset();
    destroy.mockResolvedValue(undefined);
    exit.mockResolvedValue(undefined);
    getCurrentWindow.mockReturnValue({
      destroy,
      onCloseRequested,
    });
    onCloseRequested.mockImplementation((handler: CloseHandler) => {
      closeHandler = handler;
      return Promise.resolve(unlisten);
    });
    loggerError = vi.spyOn(logger, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    loggerError.mockRestore();
  });

  it("is a no-op outside Tauri", async () => {
    isTauri.mockReturnValue(false);
    cleanup = await setupWindowCloseHandler(service);
    expect(getCurrentWindow).not.toHaveBeenCalled();
    expect(onCloseRequested).not.toHaveBeenCalled();
  });

  it("clean quit: preventDefault is synchronous; then destroy and exit", async () => {
    isTauri.mockReturnValue(true);
    let resolveQuit: (value: boolean) => void = () => undefined;
    requestQuit.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveQuit = resolve;
        }),
    );
    cleanup = await setupWindowCloseHandler(service);
    expect(closeHandler).toBeTypeOf("function");

    const done = closeHandler!({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(requestQuit).toHaveBeenCalledWith(service, expectedLabels);
    expect(destroy).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    resolveQuit(true);
    await done;
    expect(destroy).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("dirty quit: requestQuit false does not destroy or exit", async () => {
    isTauri.mockReturnValue(true);
    requestQuit.mockResolvedValue(false);
    cleanup = await setupWindowCloseHandler(service);
    await closeHandler!({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(destroy).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it("re-entrant CloseRequested after terminate started does not preventDefault", async () => {
    isTauri.mockReturnValue(true);
    requestQuit.mockResolvedValue(true);
    let releaseDestroy: () => void = () => undefined;
    destroy.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseDestroy = resolve;
        }),
    );
    cleanup = await setupWindowCloseHandler(service);

    const first = closeHandler!({ preventDefault });
    await vi.waitFor(() => {
      expect(destroy).toHaveBeenCalledOnce();
    });

    preventDefault.mockClear();
    requestQuit.mockClear();
    await closeHandler!({ preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(requestQuit).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    releaseDestroy();
    await first;
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("destroy rejection still calls exit and does not throw", async () => {
    isTauri.mockReturnValue(true);
    requestQuit.mockResolvedValue(true);
    const denied = new Error("denied");
    destroy.mockRejectedValue(denied);
    cleanup = await setupWindowCloseHandler(service);
    await expect(closeHandler!({ preventDefault })).resolves.toBeUndefined();
    expect(exit).toHaveBeenCalledWith(0);
    expect(loggerError).toHaveBeenCalledWith(
      "Window destroy failed during quit",
      denied,
    );
  });

  it("terminateAfterQuitApproved is idempotent", async () => {
    isTauri.mockReturnValue(true);
    cleanup = await setupWindowCloseHandler(service);
    await terminateAfterQuitApproved();
    await terminateAfterQuitApproved();
    expect(destroy).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("exit rejection clears closing so a later terminate can retry", async () => {
    isTauri.mockReturnValue(true);
    const denied = new Error("exit denied");
    exit.mockRejectedValueOnce(denied).mockResolvedValueOnce(undefined);
    cleanup = await setupWindowCloseHandler(service);
    await expect(terminateAfterQuitApproved()).resolves.toBeUndefined();
    expect(loggerError).toHaveBeenCalledWith("Process exit failed during quit", denied);
    await terminateAfterQuitApproved();
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(exit).toHaveBeenCalledTimes(2);
  });
});
