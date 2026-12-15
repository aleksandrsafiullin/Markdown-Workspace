import { beforeEach, describe, expect, it, vi } from "vitest";

const checkForDesktopUpdate = vi.fn();
const downloadAndInstallUpdate = vi.fn();
const relaunchApp = vi.fn();
const requestQuit = vi.fn();
const isTauri = vi.fn();

vi.mock("../../infrastructure/tauri/updater-adapter", () => ({
  UpdaterUnavailableError: class UpdaterUnavailableError extends Error {
    code = "browser_only" as const;
  },
  checkForDesktopUpdate: (...args: unknown[]) => checkForDesktopUpdate(...args),
  downloadAndInstallUpdate: (...args: unknown[]) => downloadAndInstallUpdate(...args),
  relaunchApp: (...args: unknown[]) => relaunchApp(...args),
}));

vi.mock("../../infrastructure/tauri/is-tauri", () => ({
  isTauri: () => isTauri(),
}));

vi.mock("../documents/close-coordinator", () => ({
  closeCoordinator: {
    requestQuit: (...args: unknown[]) => requestQuit(...args),
  },
}));

vi.mock("../documents/document-store", () => ({
  documentService: { id: "mock-service" },
}));

vi.mock("../../infrastructure/localization/init-i18n", () => ({
  i18n: { t: (key: string) => key },
}));

import { runUpdaterCheck, runUpdaterInstallAndRestart } from "./run-updater";

describe("runUpdater", () => {
  beforeEach(() => {
    checkForDesktopUpdate.mockReset();
    downloadAndInstallUpdate.mockReset();
    relaunchApp.mockReset();
    requestQuit.mockReset();
    isTauri.mockReset();
    isTauri.mockReturnValue(true);
  });

  it.each(["manual", "automatic"] as const)(
    "keeps a manual beta off the stable feed for %s checks",
    async (source) => {
      vi.stubEnv("VITE_MW_MANUAL_BETA", "1");
      try {
        await expect(
          runUpdaterCheck({ automaticChecks: true, source }),
        ).resolves.toEqual({ kind: "blocked", code: "disabled" });
        expect(checkForDesktopUpdate).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("allows an explicit About check when background checks are disabled", async () => {
    checkForDesktopUpdate.mockResolvedValue(null);
    await expect(
      runUpdaterCheck({ automaticChecks: false, source: "manual" }),
    ).resolves.toEqual({ kind: "up_to_date" });
    expect(checkForDesktopUpdate).toHaveBeenCalledOnce();
  });

  it("blocks background checks when they are disabled", async () => {
    await expect(
      runUpdaterCheck({ automaticChecks: false, source: "automatic" }),
    ).resolves.toEqual({ kind: "blocked", code: "disabled" });
    expect(checkForDesktopUpdate).not.toHaveBeenCalled();
  });

  it("returns available update from adapter", async () => {
    const update = {
      version: "1.0.0",
      currentVersion: "0.1.0-beta.1",
      body: "notes",
      date: null,
      raw: { id: "u" },
    };
    checkForDesktopUpdate.mockResolvedValue(update);
    await expect(
      runUpdaterCheck({ automaticChecks: true, source: "manual" }),
    ).resolves.toEqual({ kind: "available", update });
  });

  it("classifies signature errors", async () => {
    checkForDesktopUpdate.mockRejectedValue(new Error("signature verification failed"));
    await expect(
      runUpdaterCheck({ automaticChecks: true, source: "manual" }),
    ).resolves.toEqual({ kind: "error", code: "signature" });
  });

  it("refuses install when quit guard blocks dirty docs", async () => {
    requestQuit.mockResolvedValue(false);
    const result = await runUpdaterInstallAndRestart({
      version: "1.0.0",
      currentVersion: "0.1.0-beta.1",
      body: null,
      date: null,
      raw: { id: "u" } as never,
    });
    expect(result).toEqual({ kind: "blocked", code: "dirty_blocked" });
    expect(downloadAndInstallUpdate).not.toHaveBeenCalled();
    expect(relaunchApp).not.toHaveBeenCalled();
  });

  it("installs and relaunches after quit guard allows", async () => {
    requestQuit.mockResolvedValue(true);
    downloadAndInstallUpdate.mockResolvedValue(undefined);
    relaunchApp.mockResolvedValue(undefined);
    const raw = { id: "u" };
    const result = await runUpdaterInstallAndRestart({
      version: "1.0.0",
      currentVersion: "0.1.0-beta.1",
      body: null,
      date: null,
      raw: raw as never,
    });
    expect(result).toEqual({ kind: "installed" });
    expect(downloadAndInstallUpdate).toHaveBeenCalledWith(raw);
    expect(relaunchApp).toHaveBeenCalledOnce();
  });
});
