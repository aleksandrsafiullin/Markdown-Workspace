import { describe, expect, it } from "vitest";
import {
  displayMetadataValue,
  formatBuildInfoClipboard,
  sanitizeBuildTimeUtc,
  sanitizeGitCommit,
  sanitizeTargetTriple,
  sanitizeUpdateChannel,
} from "./build-metadata";

describe("build-metadata sanitize", () => {
  it("accepts short hex commits and rejects paths/metacharacters", () => {
    expect(sanitizeGitCommit("abcdef0")).toBe("abcdef0");
    expect(sanitizeGitCommit("ABCDEF0123456789")).toBe("ABCDEF012345");
    expect(sanitizeGitCommit("../x")).toBe("unknown");
    expect(sanitizeGitCommit("abc def")).toBe("unknown");
    expect(sanitizeGitCommit("abc;rm")).toBe("unknown");
    expect(sanitizeGitCommit("short")).toBe("unknown");
  });

  it("accepts ISO-8601 UTC ≤32 and rejects free-form", () => {
    expect(sanitizeBuildTimeUtc("2026-08-01T02:28:00Z")).toBe("2026-08-01T02:28:00Z");
    expect(sanitizeBuildTimeUtc("not-a-time")).toBe("unknown");
    expect(sanitizeBuildTimeUtc("2026-08-01T02:28:00.123456789Z")).toBe("unknown");
    expect(sanitizeBuildTimeUtc("")).toBe("unknown");
  });

  it("allowlists target triples", () => {
    expect(sanitizeTargetTriple("aarch64-apple-darwin")).toBe("aarch64-apple-darwin");
    expect(sanitizeTargetTriple("x86_64-pc-windows-msvc")).toBe(
      "x86_64-pc-windows-msvc",
    );
    expect(sanitizeTargetTriple("bad triple!")).toBe("unknown");
    expect(sanitizeTargetTriple("a".repeat(65))).toBe("unknown");
  });

  it("allowlists update channels case-sensitively", () => {
    expect(sanitizeUpdateChannel("dev")).toBe("dev");
    expect(sanitizeUpdateChannel("stable")).toBe("stable");
    expect(sanitizeUpdateChannel("beta")).toBe("beta");
    expect(sanitizeUpdateChannel("Stable")).toBe("dev");
    expect(sanitizeUpdateChannel("nightly")).toBe("dev");
  });

  it("formats clipboard text without paths", () => {
    const text = formatBuildInfoClipboard({
      version: "0.1.0-beta.1",
      gitCommit: "abcdef0",
      buildTimeUtc: "2026-08-01T02:28:00Z",
      targetTriple: "aarch64-apple-darwin",
      updateChannel: "dev",
    });
    expect(text).toContain("version: 0.1.0-beta.1");
    expect(text).toContain("gitCommit: abcdef0");
    expect(text).not.toMatch(/Users|\.ssh|C:\\/);
  });

  it("maps unknown values to localized label", () => {
    expect(displayMetadataValue("unknown", "Unknown")).toBe("Unknown");
    expect(displayMetadataValue("abcdef0", "Unknown")).toBe("abcdef0");
  });
});
