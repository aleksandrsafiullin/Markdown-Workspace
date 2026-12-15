import { describe, expect, it } from "vitest";
import { blobToBase64, bytesToBase64 } from "./base64";

describe("preview media base64 re-export", () => {
  it("exposes the shared W2 contract", async () => {
    expect(bytesToBase64(new Uint8Array([1, 2]))).toBe(btoa("\x01\x02"));
    const blob = new Blob([new Uint8Array([3])]);
    expect(await blobToBase64(blob)).toBe(btoa("\x03"));
  });
});
