import { describe, expect, it } from "vitest";
import {
  classifyUrl,
  isDangerousUrl,
  resolveRelativePath,
  toAbsoluteIpcPath,
} from "./url-policy";

describe("url-policy", () => {
  it("blocks javascript URLs", () => {
    expect(isDangerousUrl("javascript:alert(1)")).toBe(true);
    expect(classifyUrl("javascript:alert(1)", "/docs/note.md").kind).toBe("blocked");
  });

  it("blocks file and unsafe data schemes", () => {
    expect(classifyUrl("file:///tmp/x", null).kind).toBe("blocked");
    expect(classifyUrl("data:text/html,hi", null).kind).toBe("blocked");
    expect(isDangerousUrl("data:text/html,hi")).toBe(true);
  });

  it("allows safe data:image raster base64 URLs", () => {
    const safe = "data:image/png;base64,iVBORw0KGgo=";
    expect(isDangerousUrl(safe)).toBe(false);
    expect(isDangerousUrl("data:image/jpeg;base64,abc")).toBe(false);
    expect(isDangerousUrl("data:image/svg+xml;base64,abc")).toBe(true);
  });

  it("allows safe external links", () => {
    expect(classifyUrl("https://example.com", null).kind).toBe("safe-external");
  });

  it("resolves relative markdown paths", () => {
    const result = classifyUrl("../other.md", "/workspace/docs/note.md");
    expect(result.kind).toBe("relative-md");
    if (result.kind === "relative-md") {
      expect(resolveRelativePath("/workspace/docs/note.md", result.href)).toBe(
        "/workspace/other.md",
      );
    }
  });

  it("toAbsoluteIpcPath rejects relative and residual ..", () => {
    expect(toAbsoluteIpcPath("relative/file.pdf")).toBeNull();
    expect(toAbsoluteIpcPath("/workspace/a/../b.pdf")).toBeNull();
    expect(toAbsoluteIpcPath("/workspace/docs/file.pdf")).toBe(
      "/workspace/docs/file.pdf",
    );
    expect(toAbsoluteIpcPath("/workspace/docs/./file.pdf")).toBe(
      "/workspace/docs/file.pdf",
    );
  });
});
