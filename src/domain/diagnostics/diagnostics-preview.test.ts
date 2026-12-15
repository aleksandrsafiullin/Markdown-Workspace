import { describe, expect, it } from "vitest";
import { DIAGNOSTICS_DEFAULT_ZIP_NAME, formatLogSize } from "./diagnostics-preview";

describe("diagnostics-preview", () => {
  it("default zip name is locked", () => {
    expect(DIAGNOSTICS_DEFAULT_ZIP_NAME).toBe("markdown-workspace-diagnostics.zip");
  });

  it("formats log sizes", () => {
    expect(formatLogSize(0)).toBe("0 B");
    expect(formatLogSize(512)).toBe("512 B");
    expect(formatLogSize(2048)).toBe("2.0 KB");
    expect(formatLogSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});
