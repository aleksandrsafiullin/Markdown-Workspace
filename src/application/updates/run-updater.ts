import { closeCoordinator } from "../documents/close-coordinator";
import { documentService } from "../documents/document-store";
import {
  classifyUpdaterError,
  type UpdaterErrorCode,
} from "../../domain/updates/updater-errors";
import { gateUpdaterCheck } from "../../domain/updates/updater-policy";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import {
  checkForDesktopUpdate,
  downloadAndInstallUpdate,
  relaunchApp,
  type AvailableUpdate,
  UpdaterUnavailableError,
} from "../../infrastructure/tauri/updater-adapter";
import { i18n } from "../../infrastructure/localization/init-i18n";

export type UpdaterCheckResult =
  | { readonly kind: "up_to_date" }
  | { readonly kind: "available"; readonly update: AvailableUpdate }
  | { readonly kind: "blocked"; readonly code: UpdaterErrorCode }
  | { readonly kind: "error"; readonly code: UpdaterErrorCode };

export type UpdaterInstallResult =
  | { readonly kind: "installed" }
  | { readonly kind: "blocked"; readonly code: UpdaterErrorCode }
  | { readonly kind: "error"; readonly code: UpdaterErrorCode };

export async function runUpdaterCheck(input: {
  readonly automaticChecks: boolean;
  readonly source: "manual" | "automatic";
}): Promise<UpdaterCheckResult> {
  if (import.meta.env.VITE_MW_MANUAL_BETA === "1") {
    return { kind: "blocked", code: "disabled" };
  }
  const gate = gateUpdaterCheck({
    automaticChecks: input.automaticChecks,
    isDesktop: isTauri(),
    source: input.source,
  });
  if (gate.kind === "disabled") {
    return { kind: "blocked", code: "disabled" };
  }
  if (gate.kind === "browser_only") {
    return { kind: "blocked", code: "browser_only" };
  }

  try {
    const update = await checkForDesktopUpdate();
    if (!update) {
      return { kind: "up_to_date" };
    }
    return { kind: "available", update };
  } catch (error) {
    if (error instanceof UpdaterUnavailableError) {
      return { kind: "blocked", code: "browser_only" };
    }
    return { kind: "error", code: classifyUpdaterError(error) };
  }
}

/**
 * Install then relaunch. Runs existing quit guards so dirty buffers are never
 * silently discarded (FR-APP-009).
 */
export async function runUpdaterInstallAndRestart(
  update: AvailableUpdate,
): Promise<UpdaterInstallResult> {
  const canQuit = await closeCoordinator.requestQuit(documentService, {
    title: i18n.t("shell.closePrompt.title"),
    unsavedMessage: i18n.t("shell.closePrompt.unsaved"),
    conflictMessage: i18n.t("shell.closePrompt.conflict"),
  });
  if (!canQuit) {
    return { kind: "blocked", code: "dirty_blocked" };
  }

  try {
    await downloadAndInstallUpdate(update.raw);
    await relaunchApp();
    return { kind: "installed" };
  } catch (error) {
    return { kind: "error", code: classifyUpdaterError(error) };
  }
}
