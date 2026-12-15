import { describe, expect, it, vi } from "vitest";
import {
  createUnwiredPreviewMediaWritePort,
  PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY,
  type PreviewMediaWritePort,
} from "../ports/preview-media-write-port";
import {
  pathMatchesMediaKind,
  PREVIEW_MEDIA_INVALID_EXTENSION_KEY,
  PREVIEW_MEDIA_TOO_LARGE_KEY,
  savePreviewMedia,
} from "./save-preview-media";

function pngBlob(): Blob {
  return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], {
    type: "image/png",
  });
}

describe("pathMatchesMediaKind", () => {
  it("requires exact extension for mediaKind (jpeg ≠ jpg)", () => {
    expect(pathMatchesMediaKind("/tmp/a.png", "png")).toBe(true);
    expect(pathMatchesMediaKind("/tmp/a.PNG", "png")).toBe(true);
    expect(pathMatchesMediaKind("/tmp/a.jpeg", "jpeg")).toBe(true);
    expect(pathMatchesMediaKind("/tmp/a.jpg", "jpeg")).toBe(false);
    expect(pathMatchesMediaKind("/tmp/a.jpg", "jpg")).toBe(true);
    expect(pathMatchesMediaKind("/tmp/a.md", "png")).toBe(false);
    expect(pathMatchesMediaKind("/tmp/noext", "png")).toBe(false);
  });
});

describe("savePreviewMedia", () => {
  it("web path downloads via downloadBlob", async () => {
    const downloadBlob = vi.fn();
    const writePort: PreviewMediaWritePort = {
      writePreviewMedia: vi.fn(async () => ({
        canonicalPath: "/tmp/diagram.png",
        bytesWritten: 4,
      })),
    };

    const outcome = await savePreviewMedia(
      {
        blob: pngBlob(),
        mediaKind: "png",
        defaultName: "diagram.png",
      },
      {
        writePort,
        downloadBlob,
        isTauri: () => false,
      },
    );

    expect(outcome).toEqual({ kind: "saved", via: "download" });
    expect(downloadBlob).toHaveBeenCalledWith("diagram.png", expect.any(Blob));
    expect(writePort.writePreviewMedia).not.toHaveBeenCalled();
  });

  it("native cancel returns cancelled (silent)", async () => {
    const writePort: PreviewMediaWritePort = {
      writePreviewMedia: vi.fn(),
    };
    const outcome = await savePreviewMedia(
      {
        blob: pngBlob(),
        mediaKind: "png",
        defaultName: "diagram.png",
      },
      {
        writePort,
        downloadBlob: vi.fn(),
        isTauri: () => true,
        selectSaveLease: async () => null,
      },
    );
    expect(outcome).toEqual({ kind: "cancelled" });
    expect(writePort.writePreviewMedia).not.toHaveBeenCalled();
  });

  it("native missing Rust lease selector returns not-wired failure", async () => {
    const outcome = await savePreviewMedia(
      {
        blob: pngBlob(),
        mediaKind: "png",
        defaultName: "diagram.png",
      },
      {
        writePort: createUnwiredPreviewMediaWritePort(),
        downloadBlob: vi.fn(),
        isTauri: () => true,
      },
    );
    expect(outcome).toEqual({
      kind: "failed",
      messageKey: PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY,
    });
  });

  it("native happy path consumes a lease then writes via port", async () => {
    const writePort: PreviewMediaWritePort = {
      writePreviewMedia: vi.fn(async () => ({
        canonicalPath: "/Users/me/diagram.png",
        bytesWritten: 4,
      })),
    };
    const outcome = await savePreviewMedia(
      {
        blob: pngBlob(),
        mediaKind: "png",
        defaultName: "diagram.png",
        filters: [{ name: "PNG", extensions: ["png"] }],
      },
      {
        writePort,
        downloadBlob: vi.fn(),
        isTauri: () => true,
        selectSaveLease: async () => ({
          leaseId: "lease-preview",
          displayPath: "diagram.png",
        }),
        blobToBase64: async () => "AQID",
      },
    );

    expect(outcome).toEqual({
      kind: "saved",
      via: "native",
      path: "/Users/me/diagram.png",
    });
    expect(writePort.writePreviewMedia).toHaveBeenCalledWith({
      leaseId: "lease-preview",
      bytesBase64: "AQID",
      mediaKind: "png",
    });
  });

  it("rejects the selected lease when its display extension mismatches", async () => {
    const writePort: PreviewMediaWritePort = {
      writePreviewMedia: vi.fn(),
    };
    const outcome = await savePreviewMedia(
      {
        blob: pngBlob(),
        mediaKind: "png",
        defaultName: "diagram.png",
      },
      {
        writePort,
        downloadBlob: vi.fn(),
        isTauri: () => true,
        selectSaveLease: async () => ({
          leaseId: "lease-invalid",
          displayPath: "diagram.md",
        }),
      },
    );
    expect(outcome).toEqual({
      kind: "failed",
      messageKey: PREVIEW_MEDIA_INVALID_EXTENSION_KEY,
    });
    expect(writePort.writePreviewMedia).not.toHaveBeenCalled();
  });

  it("delegates post-selection canonical validation to Rust lease consumption", async () => {
    const writePort: PreviewMediaWritePort = {
      writePreviewMedia: vi.fn(async () => ({
        canonicalPath: "/tmp/diagram.png",
        bytesWritten: 4,
      })),
    };
    const outcome = await savePreviewMedia(
      {
        blob: pngBlob(),
        mediaKind: "png",
        defaultName: "diagram.png",
      },
      {
        writePort,
        downloadBlob: vi.fn(),
        isTauri: () => true,
        selectSaveLease: async () => ({
          leaseId: "lease-canonical",
          displayPath: "diagram.png",
        }),
      },
    );
    expect(outcome.kind).toBe("saved");
  });

  it("rejects oversize blob before encode/IPC", async () => {
    const writePort: PreviewMediaWritePort = {
      writePreviewMedia: vi.fn(),
    };
    const encode = vi.fn(async () => "AAA");
    const huge = new Blob([new Uint8Array(16 * 1024 * 1024 + 1)], {
      type: "image/png",
    });
    const outcome = await savePreviewMedia(
      {
        blob: huge,
        mediaKind: "png",
        defaultName: "diagram.png",
      },
      {
        writePort,
        downloadBlob: vi.fn(),
        isTauri: () => true,
        selectSaveLease: async () => ({
          leaseId: "lease-large",
          displayPath: "diagram.png",
        }),
        blobToBase64: encode,
      },
    );
    expect(outcome).toEqual({
      kind: "failed",
      messageKey: PREVIEW_MEDIA_TOO_LARGE_KEY,
    });
    expect(encode).not.toHaveBeenCalled();
    expect(writePort.writePreviewMedia).not.toHaveBeenCalled();
  });

  it("maps writePort errors to failed with messageKey", async () => {
    const writePort: PreviewMediaWritePort = {
      writePreviewMedia: async () => {
        throw { dto: { messageKey: "preview.media.writeDenied" } };
      },
    };
    const outcome = await savePreviewMedia(
      {
        blob: pngBlob(),
        mediaKind: "svg",
        defaultName: "diagram.svg",
      },
      {
        writePort,
        downloadBlob: vi.fn(),
        isTauri: () => true,
        selectSaveLease: async () => ({
          leaseId: "lease-error",
          displayPath: "diagram.svg",
        }),
        blobToBase64: async () => "AAA",
      },
    );
    expect(outcome).toEqual({
      kind: "failed",
      messageKey: "preview.media.writeDenied",
    });
  });

  it("unwired port throws stable not-wired key", async () => {
    const port = createUnwiredPreviewMediaWritePort();
    await expect(
      port.writePreviewMedia({
        leaseId: "lease-unwired",
        bytesBase64: "AA==",
        mediaKind: "png",
      }),
    ).rejects.toMatchObject({
      dto: { messageKey: PREVIEW_MEDIA_SAVE_NOT_WIRED_KEY },
    });
  });
});
