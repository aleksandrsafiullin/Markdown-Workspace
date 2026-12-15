import { describe, expect, it } from "vitest";
import {
  HARD_MAX_BYTES,
  HEAVY_FILE_CONFIRM_BYTES,
  LARGE_FILE_MODE_BYTES,
  SOFT_MAX_BYTES,
} from "./size-limits";

describe("document size limits", () => {
  it("matches Rust document_io 32 MiB hard / 16 MiB soft", () => {
    expect(HARD_MAX_BYTES).toBe(32 * 1024 * 1024);
    expect(SOFT_MAX_BYTES).toBe(16 * 1024 * 1024);
    expect(HARD_MAX_BYTES).toBeGreaterThan(SOFT_MAX_BYTES);
  });

  it("documents §65.8 5 MiB / 20 MiB thresholds used by P10-04 fixtures", () => {
    expect(LARGE_FILE_MODE_BYTES).toBe(5 * 1024 * 1024);
    expect(HEAVY_FILE_CONFIRM_BYTES).toBe(20 * 1024 * 1024);
    expect(HEAVY_FILE_CONFIRM_BYTES).toBeLessThan(HARD_MAX_BYTES);
    expect(LARGE_FILE_MODE_BYTES).toBeLessThan(HEAVY_FILE_CONFIRM_BYTES);
  });
});
