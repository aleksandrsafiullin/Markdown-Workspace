/**
 * Typed mirror of `md-reader-test-suite/manifest.json`.
 * Golden corpus stays at repo root — do not rewrite suite files.
 */

export interface SuiteManifest {
  readonly suite: string;
  readonly encoding: string;
  readonly clean_files: readonly string[];
  readonly intentionally_broken_files: readonly string[];
  readonly assets: readonly string[];
}

export function parseSuiteManifest(raw: unknown): SuiteManifest {
  if (raw === null || typeof raw !== "object") {
    throw new Error("Suite manifest must be an object");
  }
  const obj = raw as Record<string, unknown>;
  return {
    suite: requireString(obj.suite, "suite"),
    encoding: requireString(obj.encoding, "encoding"),
    clean_files: requireStringArray(obj.clean_files, "clean_files"),
    intentionally_broken_files: requireStringArray(
      obj.intentionally_broken_files,
      "intentionally_broken_files",
    ),
    assets: requireStringArray(obj.assets, "assets"),
  };
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Suite manifest field "${field}" must be a non-empty string`);
  }
  return value;
}

function requireStringArray(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`Suite manifest field "${field}" must be a string array`);
  }
  return value as readonly string[];
}
