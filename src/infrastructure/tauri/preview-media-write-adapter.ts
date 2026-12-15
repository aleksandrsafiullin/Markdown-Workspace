import type {
  PreviewMediaWritePort,
  WritePreviewMediaRequest,
  WritePreviewMediaResponse,
} from "../../application/ports/preview-media-write-port";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

class PreviewMediaWriteUnavailableError extends Error {
  readonly messageKey = "preview.media.saveFailed";
  readonly dto = { messageKey: "preview.media.saveFailed" };

  constructor() {
    super("preview.media.saveFailed");
    this.name = "PreviewMediaWriteUnavailableError";
  }
}

/**
 * Tauri adapter for MEDIA-01 `PreviewMediaWritePort`.
 * MEDIA-02/03 wire this via `createPreviewMediaWriteAdapter()` into `savePreviewMedia`.
 */
export class TauriPreviewMediaWriteAdapter implements PreviewMediaWritePort {
  async writePreviewMedia(
    request: WritePreviewMediaRequest,
  ): Promise<WritePreviewMediaResponse> {
    if (!isTauri()) {
      throw new PreviewMediaWriteUnavailableError();
    }
    return invokeCommand<WritePreviewMediaResponse>("write_preview_media_file", {
      request: {
        leaseId: request.leaseId,
        bytesBase64: request.bytesBase64,
        mediaKind: request.mediaKind,
      },
    });
  }
}

export function createPreviewMediaWriteAdapter(): PreviewMediaWritePort {
  return new TauriPreviewMediaWriteAdapter();
}

export const previewMediaWriteAdapter = createPreviewMediaWriteAdapter();
