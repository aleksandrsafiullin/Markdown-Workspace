/**
 * Port for writing preview media (PNG/SVG/raster) to a user-chosen path (MEDIA W3).
 * MEDIA-01 freezes this contract; MEDIA-04 implements via IPC.
 */

export type PreviewMediaKind = "png" | "svg" | "jpeg" | "jpg" | "gif" | "webp";

export interface WritePreviewMediaRequest {
  /** Opaque one-use Rust lease bound to `previewMedia.write`. */
  readonly leaseId: string;
  /** File bytes as standard base64 (use shared `bytesToBase64` / `blobToBase64`). */
  readonly bytesBase64: string;
  readonly mediaKind: PreviewMediaKind;
}

export interface WritePreviewMediaResponse {
  readonly canonicalPath: string;
  readonly bytesWritten: number;
}

export interface PreviewMediaWritePort {
  writePreviewMedia(
    request: WritePreviewMediaRequest,
  ): Promise<WritePreviewMediaResponse>;
}

/** Stable message key until MEDIA-04 wires the real adapter (i18n lands with UI). */
export const PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY = "preview.media.saveNotWired";

/**
 * Stub port used until MEDIA-04 — always fails with a stable key.
 * Tests / MEDIA-02/03 inject a fake instead.
 */
export function createUnwiredPreviewMediaWritePort(): PreviewMediaWritePort {
  return {
    async writePreviewMedia(): Promise<WritePreviewMediaResponse> {
      const error = new Error("preview media write not wired");
      (error as { messageKey?: string }).messageKey = PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY;
      (error as { dto?: { messageKey: string } }).dto = {
        messageKey: PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY,
      };
      throw error;
    },
  };
}
