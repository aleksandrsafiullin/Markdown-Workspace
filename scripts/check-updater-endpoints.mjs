#!/usr/bin/env node
/**
 * Assert shipped updater endpoints are HTTPS + allowlisted hosts.
 * Keep host list in sync with `src/domain/updates/updater-policy.ts`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");

/** @type {readonly string[]} */
export const UPDATER_FEED_HOST_ALLOWLIST = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
];

export const EXPECTED_PROD_UPDATER_ENDPOINT =
  "https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/latest/download/latest.json";

/**
 * @param {string} raw
 * @returns {boolean}
 */
export function isAllowedUpdaterFeedUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return UPDATER_FEED_HOST_ALLOWLIST.includes(host);
}

/**
 * @param {string} tauriConfJson
 * @returns {{ ok: true, endpoints: string[] } | { ok: false, error: string }}
 */
export function checkUpdaterEndpoints(tauriConfJson) {
  let conf;
  try {
    conf = JSON.parse(tauriConfJson);
  } catch (error) {
    return {
      ok: false,
      error: `JSON parse failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const endpoints = conf?.plugins?.updater?.endpoints;
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    return {
      ok: false,
      error: "plugins.updater.endpoints missing or empty",
    };
  }
  for (const endpoint of endpoints) {
    if (typeof endpoint !== "string" || !isAllowedUpdaterFeedUrl(endpoint)) {
      return {
        ok: false,
        error: `disallowed updater endpoint: ${String(endpoint)}`,
      };
    }
  }
  if (endpoints.length !== 1 || endpoints[0] !== EXPECTED_PROD_UPDATER_ENDPOINT) {
    return {
      ok: false,
      error: `updater endpoint must be exactly ${EXPECTED_PROD_UPDATER_ENDPOINT}`,
    };
  }
  return { ok: true, endpoints: endpoints.map(String) };
}

function main() {
  const result = checkUpdaterEndpoints(
    readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"),
  );
  if (!result.ok) {
    console.error(`check-updater-endpoints: FAIL — ${result.error}`);
    process.exit(1);
  }
  console.log(`check-updater-endpoints: PASS (${result.endpoints.length} endpoint(s))`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
