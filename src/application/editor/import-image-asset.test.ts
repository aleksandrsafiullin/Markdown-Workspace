import { describe, expect, it, vi } from "vitest";
import {
  importImageAsset,
  rollbackImportedImageAsset,
  type ImageAssetPort,
} from "./import-image-asset";

function tinyPng(): ArrayBuffer {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

describe("importImageAsset", () => {
  it("confirms before loadBytes and cancels without read/write", async () => {
    const write = vi.fn();
    const loadBytes = vi.fn(async () => tinyPng());
    const port: ImageAssetPort = {
      write,
      rollback: vi.fn(),
    };
    const outcome = await importImageAsset(port, {
      documentPath: "/doc/note.md",
      relativeDir: "assets",
      fileName: "x.png",
      extension: "png",
      byteLengthHint: 8,
      loadBytes,
      confirm: async () => false,
    });
    expect(outcome).toEqual({ kind: "cancelled" });
    expect(loadBytes).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("loads bytes only after confirm, then writes", async () => {
    const order: string[] = [];
    const port: ImageAssetPort = {
      write: async () => {
        order.push("write");
        return {
          canonicalPath: "/doc/assets/x.png",
          relativeMarkdownPath: "assets/x.png",
          byteLength: 8,
          rollbackToken: "tok-1",
        };
      },
      rollback: vi.fn(),
    };
    const outcome = await importImageAsset(port, {
      documentPath: "/doc/note.md",
      relativeDir: "assets",
      fileName: "pasted-image.png",
      extension: "png",
      byteLengthHint: 8,
      loadBytes: async () => {
        order.push("loadBytes");
        return tinyPng();
      },
      confirm: async () => {
        order.push("confirm");
        return true;
      },
    });
    expect(order).toEqual(["confirm", "loadBytes", "write"]);
    expect(outcome.kind).toBe("written");
    if (outcome.kind === "written") {
      expect(outcome.markdown).toBe("![pasted image](assets/x.png)");
      expect(outcome.rollbackToken).toBe("tok-1");
    }
  });

  it("rejects oversize hint before confirm", async () => {
    const write = vi.fn();
    const confirm = vi.fn(async () => true);
    const loadBytes = vi.fn(async () => tinyPng());
    const port: ImageAssetPort = { write, rollback: vi.fn() };
    const outcome = await importImageAsset(port, {
      documentPath: "/doc/note.md",
      relativeDir: "assets",
      fileName: null,
      extension: "png",
      byteLengthHint: 16 * 1024 * 1024 + 1,
      loadBytes,
      confirm,
    });
    expect(outcome).toEqual({ kind: "tooLarge" });
    expect(confirm).not.toHaveBeenCalled();
    expect(loadBytes).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("rollback delegates to port", async () => {
    const rollback = vi.fn().mockResolvedValue(undefined);
    const port: ImageAssetPort = { write: vi.fn(), rollback };
    await expect(rollbackImportedImageAsset(port, "tok")).resolves.toEqual({
      ok: true,
    });
    expect(rollback).toHaveBeenCalledWith("tok");
  });
});
