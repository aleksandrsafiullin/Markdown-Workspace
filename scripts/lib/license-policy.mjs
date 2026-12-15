/**
 * Shared license-policy constants for supply-chain scripts.
 * Keep in sync with docs/policies/license-policy.md.
 */

/** SPDX identifiers allowed for dependency attribution (normalized uppercase). */
export const ALLOWED_LICENSE_IDS = new Set([
  "MIT",
  "APACHE-2.0",
  "BSD-2-CLAUSE",
  "BSD-3-CLAUSE",
  "ISC",
  "0BSD",
  "UNLICENSE",
  "CC0-1.0",
  "MIT-0",
  "ZLIB",
  "MPL-2.0",
  "UNICODE-3.0",
  "BLUEOAK-1.0.0",
  "BSL-1.0", // Boost Software License 1.0 (not BUSL)
  "CDLA-PERMISSIVE-2.0",
]);

/**
 * Production packages whose metadata lacks a license field but were reviewed.
 * Key: name@version
 */
export const METADATA_EXCEPTIONS = new Map([
  [
    "khroma@2.1.0",
    {
      treatedAs: "MIT",
      reason: "Upstream license file is MIT; package.json omits license field",
    },
  ],
]);

/** Strong-copyleft / disallowed markers (substring match on normalized id). */
export const DISALLOWED_LICENSE_MARKERS = [
  "GPL-2.0",
  "GPL-3.0",
  "AGPL",
  "LGPL",
  "SSPL",
  "BUSL",
  "COMMONS-CLAUSE",
  "CPAL",
  "OSL-",
  "EPL-",
  "PROPRIETARY",
  "COMMERCIAL",
];

export function normalizeLicenseToken(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/^[\(\)\s]+|[\(\)\s]+$/g, "")
    .replace(/\s+/g, "-");
}

/**
 * Evaluate an SPDX-ish expression.
 * Returns { ok: boolean, reason?: string }.
 */
export function evaluateLicenseExpression(expression) {
  const raw = String(expression || "").trim();
  if (!raw || /^unknown$/i.test(raw) || /^\(none\)$/i.test(raw)) {
    return { ok: false, reason: "missing-or-unknown" };
  }

  const normalized = raw
    .replace(/\s+OR\s+/gi, " OR ")
    .replace(/\s+AND\s+/gi, " AND ")
    .replace(/\s+WITH\s+/gi, " WITH ")
    .replace(/\s*\/\s*/g, " OR ")
    .replace(/[()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // OR of AND-groups: allow if any OR branch is fully allowed
  const orBranches = normalized.split(/\s+OR\s+/i);
  for (const branch of orBranches) {
    const andParts = branch
      .split(/\s+AND\s+/i)
      .map((p) => p.trim())
      .filter(Boolean);
    if (andParts.length === 0) {
      continue;
    }
    let branchOk = true;
    for (const part of andParts) {
      // "APACHE-2.0 WITH LLVM-EXCEPTION" → base APACHE-2.0
      const [base, ...withRest] = part.split(/\s+WITH\s+/i);
      const id = normalizeLicenseToken(base);
      if (!ALLOWED_LICENSE_IDS.has(id)) {
        branchOk = false;
        break;
      }
      for (const w of withRest) {
        const exception = normalizeLicenseToken(w);
        // Only LLVM-exception is expected today
        if (exception && exception !== "LLVM-EXCEPTION") {
          branchOk = false;
          break;
        }
      }
      if (!branchOk) {
        break;
      }
      for (const marker of DISALLOWED_LICENSE_MARKERS) {
        if (id.includes(marker) && !ALLOWED_LICENSE_IDS.has(id)) {
          branchOk = false;
          break;
        }
      }
    }
    if (branchOk) {
      return { ok: true };
    }
  }

  for (const marker of DISALLOWED_LICENSE_MARKERS) {
    if (normalized.toUpperCase().includes(marker)) {
      return { ok: false, reason: `disallowed:${marker}` };
    }
  }

  return { ok: false, reason: `not-allowed:${raw}` };
}
