import type { ImageAssetExtension } from "../../domain/editor/image-paste";
import {
  altTextFromStem,
  buildMarkdownImageSnippet,
  MAX_IMAGE_ASSET_BYTES,
  sanitizeImageFileStem,
} from "../../domain/editor/image-paste";
import { bytesToBase64 } from "../preview/base64";

export interface WriteImageAssetParams {
  readonly documentPath: string;
  readonly relativeDir: string;
  readonly fileStem: string | null;
  readonly extension: ImageAssetExtension;
  readonly bytesBase64: string;
}

export interface WriteImageAssetResult {
  readonly canonicalPath: string;
  readonly relativeMarkdownPath: string;
  readonly byteLength: number;
  readonly rollbackToken: string;
}

export interface ImageAssetPort {
  write(params: WriteImageAssetParams): Promise<WriteImageAssetResult>;
  rollback(rollbackToken: string): Promise<void>;
}

export type ImportImageAssetOutcome =
  | { readonly kind: "cancelled" }
  | { readonly kind: "tooLarge" }
  | {
      readonly kind: "written";
      readonly markdown: string;
      readonly relativeMarkdownPath: string;
      readonly rollbackToken: string;
    }
  | { readonly kind: "error"; readonly messageKey: string };

export interface ImportImageAssetInput {
  readonly documentPath: string;
  readonly relativeDir: string;
  readonly fileName: string | null;
  readonly extension: ImageAssetExtension;
  /** Prefer File.size — reject before confirm / IPC when known. */
  readonly byteLengthHint: number;
  /** Loaded only after the user confirms (avoid reading clipboard bytes on Cancel). */
  readonly loadBytes: () => Promise<ArrayBuffer>;
  readonly confirm: () => Promise<boolean>;
}

function messageKeyFromError(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    "dto" in error &&
    error.dto &&
    typeof error.dto === "object" &&
    "messageKey" in error.dto &&
    typeof (error.dto as { messageKey: unknown }).messageKey === "string"
  ) {
    return (error.dto as { messageKey: string }).messageKey;
  }
  return "editor.imagePaste.writeFailed";
}

/**
 * Confirm → load bytes → write. Does not dispatch into CodeMirror;
 * caller inserts and rolls back if the view went stale.
 */
export async function importImageAsset(
  port: ImageAssetPort,
  input: ImportImageAssetInput,
): Promise<ImportImageAssetOutcome> {
  if (input.byteLengthHint > MAX_IMAGE_ASSET_BYTES) {
    return { kind: "tooLarge" };
  }

  const confirmed = await input.confirm();
  if (!confirmed) {
    return { kind: "cancelled" };
  }

  let bytes: ArrayBuffer;
  try {
    bytes = await input.loadBytes();
  } catch {
    return { kind: "error", messageKey: "editor.imagePaste.writeFailed" };
  }

  if (bytes.byteLength > MAX_IMAGE_ASSET_BYTES) {
    return { kind: "tooLarge" };
  }

  const stem = sanitizeImageFileStem(input.fileName);
  try {
    const result = await port.write({
      documentPath: input.documentPath,
      relativeDir: input.relativeDir,
      fileStem: stem,
      extension: input.extension,
      bytesBase64: bytesToBase64(new Uint8Array(bytes)),
    });
    const markdown = buildMarkdownImageSnippet(
      result.relativeMarkdownPath,
      altTextFromStem(stem),
    );
    return {
      kind: "written",
      markdown,
      relativeMarkdownPath: result.relativeMarkdownPath,
      rollbackToken: result.rollbackToken,
    };
  } catch (error) {
    return { kind: "error", messageKey: messageKeyFromError(error) };
  }
}

export async function rollbackImportedImageAsset(
  port: ImageAssetPort,
  rollbackToken: string,
): Promise<{ readonly ok: boolean }> {
  try {
    await port.rollback(rollbackToken);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
