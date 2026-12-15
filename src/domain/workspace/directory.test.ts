import { describe, expect, it } from "vitest";
import {
  clampDirectoryPageSize,
  createEmptyDirectoryListing,
  DEFAULT_DIRECTORY_PAGE_SIZE,
  MAX_DIRECTORY_PAGE_SIZE,
  mergeDirectoryListings,
} from "./directory";

describe("directory domain", () => {
  it("clamps page size within supported bounds", () => {
    expect(clampDirectoryPageSize(undefined)).toBe(DEFAULT_DIRECTORY_PAGE_SIZE);
    expect(clampDirectoryPageSize(0)).toBe(1);
    expect(clampDirectoryPageSize(MAX_DIRECTORY_PAGE_SIZE + 50)).toBe(
      MAX_DIRECTORY_PAGE_SIZE,
    );
  });

  it("merges paginated listings in order", () => {
    const first = {
      nodes: [{ id: "/a", name: "a.md", isDir: false }],
      nextCursor: "1",
      cancelled: false,
    };
    const second = {
      nodes: [{ id: "/b", name: "b.md", isDir: false }],
      nextCursor: null,
      cancelled: false,
    };

    const merged = mergeDirectoryListings(first, second);
    expect(merged.nodes.map((node) => node.name)).toEqual(["a.md", "b.md"]);
    expect(merged.nextCursor).toBeNull();
    expect(merged.cancelled).toBe(false);
  });

  it("creates an empty listing", () => {
    expect(createEmptyDirectoryListing()).toEqual({
      nodes: [],
      nextCursor: null,
      cancelled: false,
    });
  });
});
