import { describe, expect, it } from "vitest";
import { blobToBase64, bytesToBase64 } from "./base64";

describe("bytesToBase64 / blobToBase64", () => {
  it("encodes empty bytes", () => {
    expect(bytesToBase64(new Uint8Array())).toBe("");
  });

  it("encodes known PNG magic bytes", () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(bytesToBase64(bytes)).toBe(btoa("\x89PNG\r\n\x1a\n"));
  });

  it("encodes large buffers without throwing (chunk path)", () => {
    const bytes = new Uint8Array(0x9000);
    bytes.fill(0x41);
    const encoded = bytesToBase64(bytes);
    expect(encoded.length).toBeGreaterThan(0);
    expect(atob(encoded).length).toBe(0x9000);
  });

  it("blobToBase64 matches bytesToBase64", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 250]);
    const blob = new Blob([bytes], { type: "application/octet-stream" });
    expect(await blobToBase64(blob)).toBe(bytesToBase64(bytes));
  });
});
