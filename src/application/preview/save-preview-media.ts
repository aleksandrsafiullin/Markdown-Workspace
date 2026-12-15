/**
 * Frozen Save As / download orchestration for preview media (MEDIA W3).
 * MEDIA-02/03 call this API only; MEDIA-04 implements the native write port.
 */

import { MAX_IMAGE_ASSET_BYTES } from "../../domain/editor/image-paste";
import type { SaveFileDialogFilter } from "../ports/dialog-port";
import {
  PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY,
  type PreviewMediaKind,
  type PreviewMediaWritePort,
} from "../ports/preview-media-write-port";
import { blobToBase64 } from "./base64";

export type SavePreviewMediaOutcome =
  | { readonly kind: "cancelled" }
  | {
      readonly kind: "saved";
      readonly via: "native" | "download";
      /** Absolute path when `via === "native"`. */
      readonly path?: string;
    }
  | { readonly kind: "failed"; readonly messageKey: string };

export interface SavePreviewMediaInput {
  readonly blob: Blob;
  readonly mediaKind: PreviewMediaKind;
  /** Suggested filename including extension (e.g. `mermaid-diagram.png`). */
  readonly defaultName: string;
  readonly filters?: readonly SaveFileDialogFilter[];
  readonly saveDialogTitle?: string;
}

export interface SavePreviewMediaDeps {
  readonly writePort: PreviewMediaWritePort;
  /** Browser/web download helper (`downloadBlob`). */
  readonly downloadBlob: (suggestedName: string, blob: Blob) => void;
  /** Injected for tests; composition passes `isTauri` from infrastructure. */
  readonly isTauri: () => boolean;
  /** Rust-owned native Save As; absent in browser mode. */
  readonly selectSaveLease?: (
    operation: "previewMedia.write",
    defaultName?: string,
  ) => Promise<{ readonly leaseId: string; readonly displayPath: string } | null>;
  /** Override for tests; defaults to shared W2 helper. */
  readonly blobToBase64?: (blob: Blob) => Promise<string>;
}

export const PREVIEW_MEDIA_INVALID_EXTENSION_KEY = "preview.media.invalidExtension";

export const PREVIEW_MEDIA_TOO_LARGE_KEY = "preview.media.tooLarge";

/**
 * W4 FE mirror of Rust post-canonicalize extension check:
 * path extension must equal `mediaKind` (jpeg ≠ jpg).
 */
export function pathMatchesMediaKind(
  path: string,
  mediaKind: PreviewMediaKind,
): boolean {
  const trimmed = path.trim();
  const lastSlash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const base = lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) {
    return false;
  }
  const ext = base.slice(dot + 1).toLowerCase();
  return ext === mediaKind;
}

function messageKeyOf(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null) {
    const dto = (error as { dto?: { messageKey?: unknown } }).dto;
    if (dto && typeof dto.messageKey === "string") {
      return dto.messageKey;
    }
    const direct = (error as { messageKey?: unknown }).messageKey;
    if (typeof direct === "string") {
      return direct;
    }
  }
  return fallback;
}

/**
 * Save preview media bytes: web → `downloadBlob`; native → Rust lease → writePort.
 * Cancelled Save As is silent (`cancelled`). Failures carry a safe `messageKey`.
 */
export async function savePreviewMedia(
  input: SavePreviewMediaInput,
  deps: SavePreviewMediaDeps,
): Promise<SavePreviewMediaOutcome> {
  if (!deps.isTauri()) {
    try {
      deps.downloadBlob(input.defaultName, input.blob);
      return { kind: "saved", via: "download" };
    } catch {
      return { kind: "failed", messageKey: "preview.media.saveFailed" };
    }
  }

  if (!deps.selectSaveLease) {
    return { kind: "failed", messageKey: PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY };
  }

  let lease: { readonly leaseId: string; readonly displayPath: string } | null;
  try {
    lease = await deps.selectSaveLease("previewMedia.write", input.defaultName);
  } catch (error) {
    return {
      kind: "failed",
      messageKey: messageKeyOf(error, "preview.media.saveFailed"),
    };
  }

  if (!lease) {
    return { kind: "cancelled" };
  }

  if (!pathMatchesMediaKind(lease.displayPath, input.mediaKind)) {
    return { kind: "failed", messageKey: PREVIEW_MEDIA_INVALID_EXTENSION_KEY };
  }

  try {
    if (input.blob.size > MAX_IMAGE_ASSET_BYTES) {
      return { kind: "failed", messageKey: PREVIEW_MEDIA_TOO_LARGE_KEY };
    }

    const encode = deps.blobToBase64 ?? blobToBase64;
    const bytesBase64 = await encode(input.blob);
    const result = await deps.writePort.writePreviewMedia({
      leaseId: lease.leaseId,
      bytesBase64,
      mediaKind: input.mediaKind,
    });
    return {
      kind: "saved",
      via: "native",
      path: result.canonicalPath,
    };
  } catch (error) {
    return {
      kind: "failed",
      messageKey: messageKeyOf(error, "preview.media.saveFailed"),
    };
  }
}
