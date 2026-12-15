/**
 * Export asset planning (P8-01 / FR-EXPORT-002).
 *
 * Domain-pure. Decides, per image, whether it is embedded (`portable`), copied to
 * `{htmlStem}-assets/` (`linked`), kept as a remote URL, or omitted with a warning.
 *
 * Collision handling is **intra-plan only**: when two planned linked copies would
 * land on the same basename, later entries get `name-2.ext`, `name-3.ext`, … The
 * resulting relative paths are final — Rust overwrites those exact paths and never
 * invents a new basename on disk.
 */

import { classifyUrl, resolveRelativePath } from "../preview/url-policy";
import type { RemoteImagePolicy } from "../settings/app-settings-v1";
import {
  assetsDirNameFor,
  EXPORT_ASSET_EXTENSIONS,
  MAX_EXPORT_ASSET_COPIES,
  type ExportAssetMode,
  type ExportRemoteImageSchemes,
  type ExportWarningCode,
} from "./export-options";

export interface ExportImageCandidate {
  /** Stable identity assigned by the caller while walking the tree. */
  readonly id: string;
  readonly src: string;
}

export interface ExportAssetCopy {
  /** Absolute source path; re-authorized in Rust before reading. */
  readonly sourcePath: string;
  /** Path relative to the HTML parent, e.g. `note-assets/photo.png`. */
  readonly relativeDest: string;
}

export type ExportImageAction =
  | { readonly kind: "keep-remote"; readonly id: string; readonly src: string }
  | { readonly kind: "embed-local"; readonly id: string; readonly sourcePath: string }
  | {
      readonly kind: "link-local";
      readonly id: string;
      readonly sourcePath: string;
      readonly relativeDest: string;
    }
  | {
      readonly kind: "omit";
      readonly id: string;
      /**
       * `null` for a deliberate omission the user asked for (`assetMode: "omit"`), which
       * must not be surfaced as a warning.
       */
      readonly warning: ExportWarningCode | null;
    };

export interface ExportAssetPlan {
  readonly actions: readonly ExportImageAction[];
  readonly copies: readonly ExportAssetCopy[];
  readonly warnings: readonly ExportWarningCode[];
  /** Remote schemes kept by this plan — drives the export CSP `img-src`. */
  readonly remoteImages: ExportRemoteImageSchemes;
}

export interface PlanExportAssetsInput {
  readonly candidates: readonly ExportImageCandidate[];
  readonly assetMode: ExportAssetMode;
  readonly documentPath: string | null;
  readonly remoteImagePolicy: RemoteImagePolicy;
  readonly htmlStem: string;
}

function extensionOf(path: string): string {
  const base = path.slice(path.replace(/\\/g, "/").lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function isEligibleExtension(path: string): boolean {
  return (EXPORT_ASSET_EXTENSIONS as readonly string[]).includes(extensionOf(path));
}

/** Reduce a source basename to a portable, traversal-free file name. */
export function safeAssetBaseName(sourcePath: string): string {
  const normalized = sourcePath.replace(/\\/g, "/");
  const raw = normalized.slice(normalized.lastIndexOf("/") + 1);
  const dot = raw.lastIndexOf(".");
  const rawStem = dot > 0 ? raw.slice(0, dot) : raw;
  const rawExt = dot > 0 ? raw.slice(dot + 1) : "";
  const stem =
    rawStem
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 60) || "asset";
  const ext = rawExt.replace(/[^A-Za-z0-9]+/g, "").toLowerCase();
  return ext ? `${stem}.${ext}` : stem;
}

function withNumericSuffix(fileName: string, index: number): string {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) {
    return `${fileName}-${index}`;
  }
  return `${fileName.slice(0, dot)}-${index}${fileName.slice(dot)}`;
}

function isRemote(kind: string): boolean {
  return kind === "remote-image" || kind === "safe-external";
}

function remoteOmitWarning(policy: RemoteImagePolicy): ExportWarningCode {
  return policy === "ask" ? "remoteImageOmittedAskPolicy" : "remoteImageOmitted";
}

export function planExportAssets(input: PlanExportAssetsInput): ExportAssetPlan {
  const actions: ExportImageAction[] = [];
  const copies: ExportAssetCopy[] = [];
  const warnings = new Set<ExportWarningCode>();
  const assetsDir = assetsDirNameFor(input.htmlStem);
  /** Deduplicate identical sources → single copy, shared relative path. */
  const destBySource = new Map<string, string>();
  const usedDestKeys = new Set<string>();

  let keepsHttps = false;
  let keepsHttp = false;

  const omit = (id: string, warning: ExportWarningCode | null): void => {
    actions.push({ kind: "omit", id, warning });
    if (warning) {
      warnings.add(warning);
    }
  };

  for (const candidate of input.candidates) {
    const classification = classifyUrl(candidate.src, input.documentPath);

    if (isRemote(classification.kind)) {
      if (input.assetMode !== "omit" && input.remoteImagePolicy === "allow") {
        const src = candidate.src.trim();
        if (/^https:/i.test(src)) {
          keepsHttps = true;
        } else if (/^http:/i.test(src)) {
          keepsHttp = true;
        }
        actions.push({ kind: "keep-remote", id: candidate.id, src });
      } else {
        omit(candidate.id, remoteOmitWarning(input.remoteImagePolicy));
      }
      continue;
    }

    // Omit mode is what the user asked for: drop the image silently rather than
    // reporting it as an unsupported type (P8-01 review M1).
    if (input.assetMode === "omit") {
      omit(candidate.id, null);
      continue;
    }

    if (classification.kind !== "relative-asset") {
      omit(
        candidate.id,
        input.documentPath === null
          ? "imageOmittedNoDocumentPath"
          : "imageOmittedUnsupportedType",
      );
      continue;
    }

    if (!input.documentPath) {
      omit(candidate.id, "imageOmittedNoDocumentPath");
      continue;
    }

    if (!isEligibleExtension(classification.href)) {
      omit(candidate.id, "imageOmittedUnsupportedType");
      continue;
    }

    // Portable mode never inlines SVG: a `data:image/svg+xml` payload would smuggle
    // unsanitized markup past the export policy. Linked copies stay allowed (D2).
    if (input.assetMode === "portable" && extensionOf(classification.href) === "svg") {
      omit(candidate.id, "imageOmittedUnsupportedType");
      continue;
    }

    const sourcePath = resolveRelativePath(input.documentPath, classification.href);
    if (!sourcePath) {
      omit(candidate.id, "imageOmittedUnauthorized");
      continue;
    }

    if (input.assetMode === "portable") {
      actions.push({ kind: "embed-local", id: candidate.id, sourcePath });
      continue;
    }

    const existing = destBySource.get(sourcePath);
    if (existing) {
      actions.push({
        kind: "link-local",
        id: candidate.id,
        sourcePath,
        relativeDest: existing,
      });
      continue;
    }

    if (copies.length >= MAX_EXPORT_ASSET_COPIES) {
      omit(candidate.id, "imageOmittedCopyLimit");
      continue;
    }

    const base = safeAssetBaseName(sourcePath);
    let fileName = base;
    let suffix = 2;
    while (usedDestKeys.has(fileName.toLowerCase())) {
      fileName = withNumericSuffix(base, suffix);
      suffix += 1;
    }
    usedDestKeys.add(fileName.toLowerCase());
    const relativeDest = `${assetsDir}/${fileName}`;
    destBySource.set(sourcePath, relativeDest);
    copies.push({ sourcePath, relativeDest });
    actions.push({
      kind: "link-local",
      id: candidate.id,
      sourcePath,
      relativeDest,
    });
  }

  return {
    actions,
    copies,
    warnings: [...warnings],
    remoteImages: { https: keepsHttps, http: keepsHttp },
  };
}
