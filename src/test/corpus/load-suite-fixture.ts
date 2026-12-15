import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseSuiteManifest, type SuiteManifest } from "./manifest";

const SUITE_DIR_NAME = "md-reader-test-suite";
const MANIFEST_NAME = "manifest.json";
const EXPECTED_ISSUES_NAME = "EXPECTED_ISSUES.md";

let cachedRoot: string | null = null;
let cachedManifest: SuiteManifest | null = null;

function findRepoRoot(startDir: string): string | null {
  let dir = startDir;
  for (;;) {
    const manifestPath = join(dir, SUITE_DIR_NAME, MANIFEST_NAME);
    const packagePath = join(dir, "package.json");
    if (existsSync(manifestPath) && existsSync(packagePath)) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Whether the optional external Markdown corpus is available. */
export function hasSuiteFixture(startDir: string = import.meta.dirname): boolean {
  return findRepoRoot(startDir) !== null;
}

export const HAS_SUITE_FIXTURE = hasSuiteFixture();

/**
 * Resolve repository root by walking up from this module until
 * `md-reader-test-suite/manifest.json` + `package.json` are found.
 */
export function resolveRepoRoot(startDir: string = import.meta.dirname): string {
  if (cachedRoot !== null) {
    return cachedRoot;
  }
  const found = findRepoRoot(startDir);
  if (found !== null) {
    cachedRoot = found;
    return found;
  }
  throw new Error(
    `Could not locate repo root containing ${SUITE_DIR_NAME}/${MANIFEST_NAME} (started at ${startDir})`,
  );
}

/** Absolute path to `md-reader-test-suite/`. */
export function resolveSuiteRoot(startDir?: string): string {
  return join(resolveRepoRoot(startDir), SUITE_DIR_NAME);
}

export function loadSuiteManifest(startDir?: string): SuiteManifest {
  if (cachedManifest !== null && startDir === undefined) {
    return cachedManifest;
  }
  const path = join(resolveSuiteRoot(startDir), MANIFEST_NAME);
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  const manifest = parseSuiteManifest(raw);
  if (startDir === undefined) {
    cachedManifest = manifest;
  }
  return manifest;
}

/** Absolute path for a suite-relative file (e.g. `01_commonmark_basics.md`). */
export function resolveSuitePath(relativePath: string, startDir?: string): string {
  const normalized = relativePath.replace(/^\.\/+/, "");
  if (
    normalized.includes("..") ||
    normalized.startsWith("/") ||
    normalized.includes("\\")
  ) {
    throw new Error(`Refusing unsafe suite-relative path: ${relativePath}`);
  }
  return join(resolveSuiteRoot(startDir), normalized);
}

/** Read a suite file as UTF-8 text (does not strip BOM). */
export function loadSuiteText(relativePath: string, startDir?: string): string {
  return readFileSync(resolveSuitePath(relativePath, startDir), "utf8");
}

/** Read a suite asset as bytes. */
export function loadSuiteBytes(relativePath: string, startDir?: string): Buffer {
  return readFileSync(resolveSuitePath(relativePath, startDir));
}

export function loadExpectedIssues(startDir?: string): string {
  return loadSuiteText(EXPECTED_ISSUES_NAME, startDir);
}

/** Filenames from `manifest.json` `clean_files` (includes `00_TEST_INDEX.md`). */
export function listCleanFiles(startDir?: string): readonly string[] {
  return loadSuiteManifest(startDir).clean_files;
}

/** Filenames from `manifest.json` `intentionally_broken_files`. */
export function listBrokenFiles(startDir?: string): readonly string[] {
  return loadSuiteManifest(startDir).intentionally_broken_files;
}

/** Absolute asset paths listed in the manifest. */
export function listAssetPaths(startDir?: string): readonly string[] {
  const root = resolveSuiteRoot(startDir);
  return loadSuiteManifest(startDir).assets.map((rel) => join(root, rel));
}

/** Convenience aliases matching the subtask export names. */
export const CLEAN_FILES: readonly string[] = HAS_SUITE_FIXTURE ? listCleanFiles() : [];
export const BROKEN_FILES: readonly string[] = HAS_SUITE_FIXTURE
  ? listBrokenFiles()
  : [];

/** Test-only: clear path/manifest caches (e.g. after chdir simulations). */
export function resetSuiteFixtureCacheForTests(): void {
  cachedRoot = null;
  cachedManifest = null;
}
