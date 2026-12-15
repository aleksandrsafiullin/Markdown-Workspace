/** Build metadata DTO mirrored from Rust `get_build_metadata` (camelCase). */
export interface BuildMetadata {
  readonly version: string;
  readonly gitCommit: string;
  readonly buildTimeUtc: string;
  readonly targetTriple: string;
  readonly updateChannel: string;
}

export const UPDATE_CHANNELS = ["dev", "stable", "beta"] as const;
export type UpdateChannelId = (typeof UPDATE_CHANNELS)[number];

const COMMIT_RE = /^[0-9a-fA-F]{7,40}$/;
const TARGET_RE = /^[A-Za-z0-9_./-]+$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function sanitizeGitCommit(raw: string): string {
  const trimmed = raw.trim();
  if (!COMMIT_RE.test(trimmed)) {
    return "unknown";
  }
  return trimmed.length > 12 ? trimmed.slice(0, 12) : trimmed;
}

export function sanitizeBuildTimeUtc(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 32) {
    return "unknown";
  }
  if (!ISO_UTC_RE.test(trimmed)) {
    return "unknown";
  }
  return trimmed;
}

export function sanitizeTargetTriple(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 64 || !TARGET_RE.test(trimmed)) {
    return "unknown";
  }
  return trimmed;
}

export function sanitizeUpdateChannel(raw: string): UpdateChannelId {
  const trimmed = raw.trim();
  if ((UPDATE_CHANNELS as readonly string[]).includes(trimmed)) {
    return trimmed as UpdateChannelId;
  }
  return "dev";
}

export function formatBuildInfoClipboard(meta: BuildMetadata): string {
  return [
    `version: ${meta.version}`,
    `gitCommit: ${meta.gitCommit}`,
    `buildTimeUtc: ${meta.buildTimeUtc}`,
    `targetTriple: ${meta.targetTriple}`,
    `updateChannel: ${meta.updateChannel}`,
  ].join("\n");
}

export function displayMetadataValue(value: string, unknownLabel: string): string {
  return value === "unknown" || value.length === 0 ? unknownLabel : value;
}
