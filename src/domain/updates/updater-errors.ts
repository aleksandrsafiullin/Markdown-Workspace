/**
 * Map opaque updater/plugin failures to stable UI codes (safe copy only).
 */

export type UpdaterErrorCode =
  | "disabled"
  | "browser_only"
  | "offline"
  | "network"
  | "signature"
  | "malformed"
  | "platform_mismatch"
  | "dirty_blocked"
  | "cancelled"
  | "unknown";

export function classifyUpdaterError(error: unknown): UpdaterErrorCode {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error ?? "");
  const lower = message.toLowerCase();

  if (
    lower.includes("signature") ||
    lower.includes("minisign") ||
    lower.includes("public key") ||
    lower.includes("pubkey") ||
    lower.includes("verification")
  ) {
    return "signature";
  }
  if (
    lower.includes("json") ||
    lower.includes("parse") ||
    lower.includes("deserialize") ||
    lower.includes("malformed") ||
    lower.includes("invalid manifest")
  ) {
    return "malformed";
  }
  if (
    lower.includes("platform") ||
    lower.includes("arch") ||
    lower.includes("target") ||
    lower.includes("no release for")
  ) {
    return "platform_mismatch";
  }
  if (
    lower.includes("offline") ||
    lower.includes("failed to lookup") ||
    lower.includes("dns") ||
    lower.includes("nodename nor servname") ||
    lower.includes("network is unreachable")
  ) {
    return "offline";
  }
  if (
    lower.includes("network") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("connection") ||
    lower.includes("http") ||
    lower.includes("fetch") ||
    lower.includes("status")
  ) {
    return "network";
  }
  if (lower.includes("cancel")) {
    return "cancelled";
  }
  return "unknown";
}
