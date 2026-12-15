import { describe, expect, it, vi } from "vitest";

vi.mock("./is-tauri", () => ({
  isTauri: () => true,
}));

vi.mock("./invoke", () => ({
  invokeCommand: vi.fn(async () => ({
    canonicalPath: "/tmp/diagram.png",
    bytesWritten: 8,
  })),
}));

import { invokeCommand } from "./invoke";
import { createPreviewMediaWriteAdapter } from "./preview-media-write-adapter";

describe("TauriPreviewMediaWriteAdapter", () => {
  it("invokes write_preview_media_file with frozen request shape", async () => {
    const port = createPreviewMediaWriteAdapter();
    const result = await port.writePreviewMedia({
      leaseId: "lease-preview",
      bytesBase64: "AQID",
      mediaKind: "png",
    });

    expect(invokeCommand).toHaveBeenCalledWith("write_preview_media_file", {
      request: {
        leaseId: "lease-preview",
        bytesBase64: "AQID",
        mediaKind: "png",
      },
    });
    expect(result).toEqual({
      canonicalPath: "/tmp/diagram.png",
      bytesWritten: 8,
    });
  });
});
