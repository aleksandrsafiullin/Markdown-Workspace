import { describe, expect, it } from "vitest";
import {
  clampOutlineLine,
  countDocumentLines,
  isPreviewApproximatelyCenterAligned,
  isPreviewSourceLineInView,
  navigatePreviewToOutlineLine,
  navigatePreviewToOutlineLineCenter,
  outlineLineFromPreviewScroll,
} from "./content-region-outline";

const entries = [
  { line: 1, offsetTop: 16, height: 0 },
  { line: 5, offsetTop: 160, height: 0 },
  { line: 10, offsetTop: 400, height: 0 },
] as const;

const centerEntries = [
  { line: 1, offsetTop: 16, height: 40 },
  { line: 5, offsetTop: 160, height: 80 },
  { line: 10, offsetTop: 400, height: 120 },
] as const;

const preview = {
  scrollTop: 0,
  scrollHeight: 1000,
  clientHeight: 500,
};

describe("content-region-outline", () => {
  it("counts document lines with a minimum of one", () => {
    expect(countDocumentLines("")).toBe(1);
    expect(countDocumentLines("# One\n## Two\n")).toBe(3);
  });

  it("clamps outline navigation targets", () => {
    expect(clampOutlineLine(0, 10)).toBe(1);
    expect(clampOutlineLine(99, 10)).toBe(10);
    expect(clampOutlineLine(4, 10)).toBe(4);
  });

  it("start-aligns preview to the mapped outline line (offset, not ratio)", () => {
    const target = { ...preview, scrollTop: 0 };
    const line = navigatePreviewToOutlineLine(10, 20, target, {
      entries,
      paddingTop: 16,
    });

    expect(line).toBe(10);
    // offset 400 - padding 16 = 384 (ratio legacy would be 1000-500=500 * 1.0 = 500)
    expect(target.scrollTop).toBe(384);
  });

  it("center-aligns preview so block mid ≈ viewport mid", () => {
    const target = { ...preview, scrollTop: 0 };
    const line = navigatePreviewToOutlineLineCenter(10, 20, target, {
      entries: centerEntries,
      paddingTop: 16,
    });

    expect(line).toBe(10);
    // offsetTop 400 + height/2 60 - clientHeight/2 250 = 210
    expect(target.scrollTop).toBe(210);
    const blockCenter = 400 + 120 / 2;
    const viewportCenter = target.scrollTop + target.clientHeight / 2;
    expect(blockCenter).toBe(viewportCenter);
  });

  it("center navigate falls back to start when height is 0", () => {
    const target = { ...preview, scrollTop: 0 };
    const line = navigatePreviewToOutlineLineCenter(10, 20, target, {
      entries,
      paddingTop: 16,
    });

    expect(line).toBe(10);
    expect(target.scrollTop).toBe(384);
  });

  it("detects approximate center alignment within tolerance", () => {
    const target = {
      ...preview,
      scrollTop: 210,
    };
    expect(
      isPreviewApproximatelyCenterAligned(10, 20, target, {
        entries: centerEntries,
        paddingTop: 16,
      }),
    ).toBe(true);
    target.scrollTop = 230;
    expect(
      isPreviewApproximatelyCenterAligned(10, 20, target, {
        entries: centerEntries,
        paddingTop: 16,
        tolerancePx: 8,
      }),
    ).toBe(false);
  });

  it("detects whether a source-line block intersects the viewport", () => {
    const target = {
      ...preview,
      scrollTop: 0,
    };
    // line 10 @ 400..520 — outside top 0..500? 400 < 500 → in view
    expect(
      isPreviewSourceLineInView(10, 20, target, {
        entries: centerEntries,
      }),
    ).toBe(true);
    target.scrollTop = 600;
    // viewport 600..1100 — block 400..520 no longer intersects
    expect(
      isPreviewSourceLineInView(10, 20, target, {
        entries: centerEntries,
      }),
    ).toBe(false);
    // Unmeasured: do not claim out-of-view (avoids edit yank mid-remount)
    expect(
      isPreviewSourceLineInView(10, 20, target, {
        entries: [],
      }),
    ).toBe(true);
  });

  it("derives outline line from preview scroll via offsets", () => {
    const line = outlineLineFromPreviewScroll(
      { ...preview, scrollTop: 200 },
      { entries, paddingTop: 16 },
    );

    // viewportStart = 216 → nearest ≤ is line 5 @ 160
    expect(line).toBe(5);
  });
});
