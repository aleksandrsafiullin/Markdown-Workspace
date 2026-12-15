import { TauriInvokeError } from "../../infrastructure/tauri/invoke";

function messageKeyFromError(error: unknown, fallbackKey: string): string {
  if (error instanceof TauriInvokeError) {
    return error.dto.messageKey;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "messageKey" in error &&
    typeof (error as { messageKey: unknown }).messageKey === "string"
  ) {
    return (error as { messageKey: string }).messageKey;
  }
  return fallbackKey;
}

/**
 * Stable toast id so identical workspace-error messages replace in place
 * instead of stacking (`Date.now()` spam).
 */
export function workspaceErrorToastId(message: string): string {
  return `workspace-error:${message}`;
}

/**
 * Map invoke failures to a workspace-error toast via `messageKey` (P8-06 D10).
 * Also honors plain errors that expose a `messageKey` string (dialog/export gates).
 */
export function notifyInvokeError(
  error: unknown,
  t: (key: string) => string,
  fallbackKey = "errors.fileOperationFailed",
): void {
  const message = t(messageKeyFromError(error, fallbackKey));
  window.dispatchEvent(new CustomEvent("workspace-error", { detail: message }));
}
