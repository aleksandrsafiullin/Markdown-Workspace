import { describe, expect, it } from "vitest";
import {
  mapEditorLineToPreviewScroll,
  mapEditorLineToPreviewScrollCenter,
  mapPreviewScrollToEditorLine,
} from "./scroll-sync";
import type { MeasuredSourceLine } from "./source-line-dom";

describe("scroll-sync offset mapping", () => {
  const entries: MeasuredSourceLine[] = [
    { line: 1, offsetTop: 24, height: 0 },
    { line: 10, offsetTop: 240, height: 0 },
    { line: 30, offsetTop: 720, height: 0 },
  ];

  const preview = { scrollTop: 0, scrollHeight: 1200, clientHeight: 400 };
  const paddingTop = 24;

  it("maps editor line to start-of-window scrollTop (not ratio)", () => {
    // Line 20 → nearest ≤20 is line 10 @ offset 240 → 240 - 24 = 216
    const scrollTop = mapEditorLineToPreviewScroll(20, entries, preview, paddingTop);
    expect(scrollTop).toBe(216);
  });

  it("aligns exact heading line to its block start", () => {
    expect(mapEditorLineToPreviewScroll(30, entries, preview, paddingTop)).toBe(696);
  });

  it("returns 0 for empty map", () => {
    expect(mapEditorLineToPreviewScroll(5, [], preview, paddingTop)).toBe(0);
  });

  it("clamps to max scroll", () => {
    const shortPreview = { scrollTop: 0, scrollHeight: 450, clientHeight: 400 };
    // 720 - 24 = 696 would exceed maxScroll 50
    expect(mapEditorLineToPreviewScroll(30, entries, shortPreview, paddingTop)).toBe(
      50,
    );
  });

  it("maps preview scroll back via DOM offsets (not ratio index)", () => {
    // viewportStart = 250 + 24 = 274 → nearest ≤ is line 10 @ 240
    expect(mapPreviewScrollToEditorLine(250, entries, preview, paddingTop)).toBe(10);
  });

  it("returns line 1 for empty reverse map", () => {
    expect(mapPreviewScrollToEditorLine(100, [], preview, paddingTop)).toBe(1);
  });

  it("does not use document-length ratio for mid-document lines", () => {
    // Ratio legacy for index of line 10 among 3 entries would be 0.5 * 800 = 400.
    // Offset mapping must land on 240 - padding = 216.
    const scrollTop = mapEditorLineToPreviewScroll(10, entries, preview, paddingTop);
    expect(scrollTop).toBe(216);
    expect(scrollTop).not.toBe(400);
  });
});

describe("scroll-sync center mapping", () => {
  const entries: MeasuredSourceLine[] = [
    { line: 1, offsetTop: 24, height: 40 },
    { line: 10, offsetTop: 240, height: 80 },
    { line: 30, offsetTop: 720, height: 120 },
  ];

  const preview = { scrollTop: 0, scrollHeight: 1200, clientHeight: 400 };
  const paddingTop = 24;

  it("centers block so offsetTop + height/2 ≈ scrollTop + clientHeight/2", () => {
    // Line 20 → best is line 10 @ 240 height 80
    // scrollTop = 240 + 40 - 200 = 80
    const scrollTop = mapEditorLineToPreviewScrollCenter(
      20,
      entries,
      preview,
      paddingTop,
    );
    expect(scrollTop).toBe(80);
    const blockCenter = 240 + 80 / 2;
    const viewportCenter = scrollTop + preview.clientHeight / 2;
    expect(blockCenter).toBe(viewportCenter);
  });

  it("centers an exact heading line", () => {
    // 720 + 60 - 200 = 580
    expect(mapEditorLineToPreviewScrollCenter(30, entries, preview, paddingTop)).toBe(
      580,
    );
  });

  it("returns 0 for empty map", () => {
    expect(mapEditorLineToPreviewScrollCenter(5, [], preview, paddingTop)).toBe(0);
  });

  it("clamps oversize center offset to max scroll", () => {
    const shortPreview = { scrollTop: 0, scrollHeight: 450, clientHeight: 400 };
    // 720 + 60 - 200 = 580 would exceed maxScroll 50
    expect(
      mapEditorLineToPreviewScrollCenter(30, entries, shortPreview, paddingTop),
    ).toBe(50);
  });

  it("clamps negative center result to 0", () => {
    // Line 1: 24 + 20 - 200 = -156 → 0
    expect(mapEditorLineToPreviewScrollCenter(1, entries, preview, paddingTop)).toBe(0);
  });

  it("falls back to start mapper when height is 0", () => {
    const zeroHeight: MeasuredSourceLine[] = [{ line: 10, offsetTop: 240, height: 0 }];
    expect(
      mapEditorLineToPreviewScrollCenter(10, zeroHeight, preview, paddingTop),
    ).toBe(mapEditorLineToPreviewScroll(10, zeroHeight, preview, paddingTop));
  });

  it("does not subtract paddingTop from the center formula", () => {
    // Same scrollTop with or without padding — geometric mid-line only
    const withPad = mapEditorLineToPreviewScrollCenter(10, entries, preview, 24);
    const withoutPad = mapEditorLineToPreviewScrollCenter(10, entries, preview, 0);
    expect(withPad).toBe(withoutPad);
    expect(withPad).toBe(80);
  });
});
