/**
 * Static update-manifest shape (Tauri 2 static JSON). Used for harness /
 * unit validation of malformed feeds — the native plugin remains authoritative
 * for signature verification at install time.
 */

export interface UpdatePlatformArtifact {
  readonly url: string;
  readonly signature: string;
}

export interface StaticUpdateManifest {
  readonly version: string;
  readonly notes?: string;
  readonly pub_date?: string;
  readonly platforms: Readonly<Record<string, UpdatePlatformArtifact>>;
}

export type ManifestValidationError =
  | "not_object"
  | "missing_version"
  | "invalid_version"
  | "missing_platforms"
  | "empty_platforms"
  | "platform_incomplete"
  | "invalid_platform_url"
  | "empty_signature"
  | "invalid_pub_date";

const SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

const PLATFORM_KEY_RE = /^(linux|darwin|windows)-(x86_64|aarch64|i686|armv7)$/;

export function parseStaticUpdateManifest(
  raw: unknown,
):
  | { readonly ok: true; readonly manifest: StaticUpdateManifest }
  | { readonly ok: false; readonly error: ManifestValidationError } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "not_object" };
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.version !== "string" || record.version.trim().length === 0) {
    return { ok: false, error: "missing_version" };
  }
  if (!SEMVER_RE.test(record.version.trim())) {
    return { ok: false, error: "invalid_version" };
  }
  if (typeof record.platforms !== "object" || record.platforms === null) {
    return { ok: false, error: "missing_platforms" };
  }
  const platformsIn = record.platforms as Record<string, unknown>;
  const keys = Object.keys(platformsIn);
  if (keys.length === 0) {
    return { ok: false, error: "empty_platforms" };
  }

  const platforms: Record<string, UpdatePlatformArtifact> = {};
  for (const key of keys) {
    if (!PLATFORM_KEY_RE.test(key)) {
      return { ok: false, error: "platform_incomplete" };
    }
    const entry = platformsIn[key];
    if (typeof entry !== "object" || entry === null) {
      return { ok: false, error: "platform_incomplete" };
    }
    const platform = entry as Record<string, unknown>;
    if (typeof platform.url !== "string" || platform.url.trim().length === 0) {
      return { ok: false, error: "platform_incomplete" };
    }
    try {
      const url = new URL(platform.url);
      if (url.protocol !== "https:") {
        return { ok: false, error: "invalid_platform_url" };
      }
    } catch {
      return { ok: false, error: "invalid_platform_url" };
    }
    if (
      typeof platform.signature !== "string" ||
      platform.signature.trim().length === 0
    ) {
      return { ok: false, error: "empty_signature" };
    }
    platforms[key] = {
      url: platform.url.trim(),
      signature: platform.signature.trim(),
    };
  }

  if (record.pub_date !== undefined) {
    if (
      typeof record.pub_date !== "string" ||
      Number.isNaN(Date.parse(record.pub_date))
    ) {
      return { ok: false, error: "invalid_pub_date" };
    }
  }

  return {
    ok: true,
    manifest: {
      version: record.version.trim(),
      notes: typeof record.notes === "string" ? record.notes : undefined,
      pub_date: typeof record.pub_date === "string" ? record.pub_date : undefined,
      platforms,
    },
  };
}

/** Reject obviously forged / placeholder signatures before any install attempt. */
export function looksLikeMinisignSignature(signature: string): boolean {
  const trimmed = signature.trim();
  // Tauri .sig files are base64 minisign signatures (typically long).
  if (trimmed.length < 64) {
    return false;
  }
  return /^[A-Za-z0-9+/=]+$/.test(trimmed);
}

type SemVer = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
};

function parseSemVer(value: string): SemVer | null {
  const match = SEMVER_RE.exec(value.trim());
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4]?.split(".") ?? [],
  };
}

/**
 * Return true only for a strictly newer valid SemVer. This is a defensive
 * application-level guard in addition to the native updater's feed checks;
 * malformed or downgrade manifests are never offered for installation.
 */
export function isNewerVersion(current: string, candidate: string): boolean {
  const a = parseSemVer(current);
  const b = parseSemVer(candidate);
  if (!a || !b) {
    return false;
  }
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) {
      return b[key] > a[key];
    }
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return a.prerelease.length > 0 && b.prerelease.length === 0;
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < length; i += 1) {
    const left = a.prerelease[i];
    const right = b.prerelease[i];
    if (left === right) {
      continue;
    }
    if (left === undefined) {
      return true;
    }
    if (right === undefined) {
      return false;
    }
    const leftNumeric = /^(0|[1-9]\d*)$/.test(left);
    const rightNumeric = /^(0|[1-9]\d*)$/.test(right);
    if (leftNumeric && rightNumeric) {
      return Number(right) > Number(left);
    }
    if (leftNumeric !== rightNumeric) {
      return leftNumeric;
    }
    return right > left;
  }
  return false;
}
