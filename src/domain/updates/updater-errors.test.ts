import { describe, expect, it } from "vitest";
import { classifyUpdaterError } from "./updater-errors";

describe("classifyUpdaterError", () => {
  it("classifies signature failures", () => {
    expect(classifyUpdaterError(new Error("signature verification failed"))).toBe(
      "signature",
    );
    expect(classifyUpdaterError("minisign: invalid signature")).toBe("signature");
  });

  it("classifies malformed manifests", () => {
    expect(classifyUpdaterError(new Error("failed to parse JSON"))).toBe("malformed");
  });

  it("classifies offline / network", () => {
    expect(classifyUpdaterError(new Error("dns lookup failed offline"))).toBe(
      "offline",
    );
    expect(classifyUpdaterError(new Error("connection timed out"))).toBe("network");
  });

  it("classifies platform mismatch", () => {
    expect(classifyUpdaterError(new Error("no release for this platform/arch"))).toBe(
      "platform_mismatch",
    );
  });
});
