import { isTauri } from "./is-tauri";
import { closeCoordinator } from "../../application/documents/close-coordinator";
import type { DocumentService } from "../../application/documents/document-service";
import { i18n } from "../localization/init-i18n";
import { logger } from "../logging/logger";

let closing = false;

function closePromptLabels(): {
  title: string;
  unsavedMessage: string;
  conflictMessage: string;
} {
  return {
    title: i18n.t("shell.closePrompt.title"),
    unsavedMessage: i18n.t("shell.closePrompt.unsaved"),
    conflictMessage: i18n.t("shell.closePrompt.conflict"),
  };
}

/**
 * Destroy the main window then exit the process. Idempotent while a quit is
 * already in flight (re-entrant CloseRequested / prompt completion).
 */
export async function terminateAfterQuitApproved(): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  if (!isTauri()) {
    return;
  }

  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().destroy();
  } catch (error) {
    logger.error("Window destroy failed during quit", error);
  }

  try {
    const { exit } = await import("@tauri-apps/plugin-process");
    await exit(0);
  } catch (error) {
    logger.error("Process exit failed during quit", error);
    closing = false;
  }
}

export async function setupWindowCloseHandler(
  service: DocumentService,
): Promise<() => void> {
  const resetClosing = (): void => {
    closing = false;
  };

  if (!isTauri()) {
    return resetClosing;
  }

  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const appWindow = getCurrentWindow();
  closing = false;
  const unlisten = await appWindow.onCloseRequested(async (event) => {
    if (closing) {
      return;
    }
    event.preventDefault();
    const canClose = await closeCoordinator.requestQuit(service, closePromptLabels());
    if (canClose) {
      await terminateAfterQuitApproved();
    }
  });
  return () => {
    closing = false;
    unlisten();
  };
}
