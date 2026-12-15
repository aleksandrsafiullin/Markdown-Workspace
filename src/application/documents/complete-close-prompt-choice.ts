import { terminateAfterQuitApproved } from "../../infrastructure/tauri/window-close-handler";
import { closeCoordinator, type ClosePromptChoice } from "./close-coordinator";
import type { DocumentService } from "./document-service";

/**
 * Resolve Save/Discard/Cancel on the close prompt. If this was a quit scan and
 * the last dirty document is done, terminate the app. Tab close never quits.
 */
export async function completeClosePromptChoice(
  service: DocumentService,
  choice: ClosePromptChoice,
  labels: { title: string; unsavedMessage: string; conflictMessage: string },
): Promise<void> {
  const quitting = closeCoordinator.isQuitPending();
  const finished = await closeCoordinator.resolvePrompt(service, choice, labels);
  if (quitting && finished) {
    await terminateAfterQuitApproved();
  }
}
