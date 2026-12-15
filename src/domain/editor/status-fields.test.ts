import { describe, expect, it } from "vitest";
import { LARGE_FILE_CHAR_THRESHOLD } from "../diagnostics/link-diagnostics";
import {
  isLargeFileDocument,
  isViewMode,
  recoveryChipFromAggregate,
  selectionLengthFromRange,
} from "./status-fields";

describe("status-fields", () => {
  it("computes selection length from range", () => {
    expect(selectionLengthFromRange(0, 0)).toBe(0);
    expect(selectionLengthFromRange(2, 7)).toBe(5);
    expect(selectionLengthFromRange(7, 2)).toBe(0);
  });

  it("flags large files by threshold or soft warning", () => {
    expect(isLargeFileDocument(LARGE_FILE_CHAR_THRESHOLD)).toBe(false);
    expect(isLargeFileDocument(LARGE_FILE_CHAR_THRESHOLD + 1)).toBe(true);
    expect(isLargeFileDocument(10, true)).toBe(true);
  });

  it("surfaces only non-clean recovery chips", () => {
    expect(recoveryChipFromAggregate("clean")).toBeNull();
    expect(recoveryChipFromAggregate("disabled")).toBeNull();
    expect(recoveryChipFromAggregate("pending")).toBe("pending");
    expect(recoveryChipFromAggregate("protected")).toBe("protected");
    expect(recoveryChipFromAggregate("unavailable")).toBe("unavailable");
  });

  it("narrows view modes", () => {
    expect(isViewMode("split")).toBe(true);
    expect(isViewMode("bogus")).toBe(false);
  });
});
