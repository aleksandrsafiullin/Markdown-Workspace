/**
 * Evidence: Mermaid leave must keep foreignObject labels.
 * User attachments were 300×67 / 300×145 PNG — unusable.
 * sanitizeExportSvg strips FO → also unusable for Mermaid.
 */
import { describe, expect, it } from "vitest";
import {
  sanitizeExportSvg,
  sanitizePreviewSvg,
  sanitizeStandaloneSvg,
} from "../../export/svg-sanitize";

const SUITE_SEQUENCE_LIKE = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="145" viewBox="0 0 300 145">
  <style type="text/css">#seq .actor{fill:#eee}</style>
  <foreignObject width="50" height="20"><div xmlns="http://www.w3.org/1999/xhtml">User</div></foreignObject>
  <foreignObject width="50" height="20"><div xmlns="http://www.w3.org/1999/xhtml">Editor</div></foreignObject>
  <foreignObject width="50" height="20"><div xmlns="http://www.w3.org/1999/xhtml">Preview</div></foreignObject>
  <text>Edit Markdown</text>
</svg>`;

describe("Mermaid leave sanitize policy (04_code_math_mermaid)", () => {
  it("export sanitize strips FO labels (must NOT be used for Mermaid leave)", () => {
    const exported = sanitizeExportSvg(SUITE_SEQUENCE_LIKE);
    expect(exported).toBeTruthy();
    expect(exported!).not.toContain("foreignObject");
    expect(exported!).not.toContain("User");
  });

  it("preview sanitize keeps FO labels + style (correct Mermaid leave path)", () => {
    const left = sanitizePreviewSvg(SUITE_SEQUENCE_LIKE);
    expect(left).toBeTruthy();
    expect(left!).toContain("foreignObject");
    expect(left!).toContain("User");
    expect(left!).toContain("Editor");
    expect(left!).toContain("Preview");
    expect(left!).toContain("<style");
    // Still strips active content
    expect(left!).not.toMatch(/<script/i);
  });

  it("standalone sanitize is strict and never keeps preview-only markup", () => {
    const left = sanitizeStandaloneSvg(SUITE_SEQUENCE_LIKE);
    expect(left).toBeTruthy();
    expect(left!).not.toContain("foreignObject");
    expect(left!).not.toContain("<style");
  });
});
