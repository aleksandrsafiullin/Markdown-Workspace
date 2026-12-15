/**
 * Signed updater policy (FR-APP-008 / §63).
 * Feed hosts are allowlisted for config validation; the Tauri updater plugin
 * performs cryptographic signature verification natively (non-bypassable).
 */

/** Production update feed for the owner-approved public repository. */
export const UPDATER_PROD_ENDPOINT =
  "https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/latest/download/latest.json";

/** Hosts permitted for updater manifests / artifacts (config + docs allowlist). */
export const UPDATER_FEED_HOST_ALLOWLIST = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
] as const;

export type UpdaterFeedHost = (typeof UPDATER_FEED_HOST_ALLOWLIST)[number];

export type UpdaterCheckGate =
  | { readonly kind: "allow" }
  | { readonly kind: "disabled" }
  | { readonly kind: "browser_only" };

export function gateUpdaterCheck(input: {
  readonly automaticChecks: boolean;
  readonly isDesktop: boolean;
  /** Manual About checks remain available when automatic checks are disabled. */
  readonly source: "manual" | "automatic";
}): UpdaterCheckGate {
  if (!input.isDesktop) {
    return { kind: "browser_only" };
  }
  // The setting controls background traffic only. About → Check for updates is
  // an explicit user action and remains available for manual-only/offline-first
  // users.
  if (input.source === "automatic" && !input.automaticChecks) {
    return { kind: "disabled" };
  }
  return { kind: "allow" };
}

export function isAllowedUpdaterFeedUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (UPDATER_FEED_HOST_ALLOWLIST as readonly string[]).includes(host);
}

export function resolveConfiguredEndpoints(channel: "stable"): readonly string[] {
  // Channel is stable-only today; shipped binaries use the single strict endpoint.
  void channel;
  return [UPDATER_PROD_ENDPOINT];
}
