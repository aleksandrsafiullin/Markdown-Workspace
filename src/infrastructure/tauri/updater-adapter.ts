import type { Update } from "@tauri-apps/plugin-updater";
import { isNewerVersion } from "../../domain/updates/update-manifest";
import { isTauri } from "./is-tauri";

export class UpdaterUnavailableError extends Error {
  readonly code = "browser_only" as const;

  constructor(message = "Updater requires the desktop app") {
    super(message);
    this.name = "UpdaterUnavailableError";
  }
}

export interface AvailableUpdate {
  readonly version: string;
  readonly currentVersion: string;
  readonly body: string | null;
  readonly date: string | null;
  /** Opaque handle for download/install (desktop only). */
  readonly raw: Update;
}

export async function checkForDesktopUpdate(): Promise<AvailableUpdate | null> {
  if (!isTauri()) {
    throw new UpdaterUnavailableError();
  }
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) {
    return null;
  }
  if (!isNewerVersion(update.currentVersion, update.version)) {
    return null;
  }
  return {
    version: update.version,
    currentVersion: update.currentVersion,
    body: update.body ?? null,
    date: update.date ?? null,
    raw: update,
  };
}

export async function downloadAndInstallUpdate(update: Update): Promise<void> {
  if (!isTauri()) {
    throw new UpdaterUnavailableError();
  }
  await update.downloadAndInstall();
}

export async function relaunchApp(): Promise<void> {
  if (!isTauri()) {
    throw new UpdaterUnavailableError();
  }
  const { relaunch } = await import("@tauri-apps/plugin-process");
  await relaunch();
}
