import { describe, expect, it } from "vitest";
import {
  formatQuickOpenLabel,
  fuzzyMatchScore,
  rankQuickOpenResults,
  type QuickOpenFileEntry,
} from "./quick-open";

function entry(
  overrides: Partial<QuickOpenFileEntry> &
    Pick<QuickOpenFileEntry, "path" | "fileName" | "rootRelativePath">,
): QuickOpenFileEntry {
  return {
    rootId: "root-1",
    ...overrides,
  };
}

describe("fuzzyMatchScore", () => {
  it("matches subsequence characters in order", () => {
    expect(fuzzyMatchScore("rd", "README.md")).toBeGreaterThan(0);
  });

  it("returns -1 when query characters are missing", () => {
    expect(fuzzyMatchScore("zzz", "README.md")).toBe(-1);
  });

  it("prefers prefix matches", () => {
    const prefix = fuzzyMatchScore("read", "README.md");
    const middle = fuzzyMatchScore("ead", "README.md");
    expect(prefix).toBeGreaterThan(middle);
  });
});

describe("rankQuickOpenResults", () => {
  const entries: QuickOpenFileEntry[] = [
    entry({
      path: "/ws/docs/readme.md",
      fileName: "readme.md",
      rootRelativePath: "docs/readme.md",
    }),
    entry({
      path: "/ws/src/readme.md",
      fileName: "readme.md",
      rootRelativePath: "src/readme.md",
    }),
    entry({
      path: "/ws/src/index.ts",
      fileName: "index.ts",
      rootRelativePath: "src/index.ts",
    }),
  ];

  it("ranks better fuzzy matches first", () => {
    const ranked = rankQuickOpenResults("readme", entries, []);
    expect(ranked[0]?.entry.fileName).toBe("readme.md");
    expect(ranked.length).toBeGreaterThanOrEqual(2);
  });

  it("boosts recently opened files", () => {
    const ranked = rankQuickOpenResults("", entries, ["/ws/src/index.ts"]);
    expect(ranked[0]?.entry.path).toBe("/ws/src/index.ts");
  });

  it("disambiguates duplicate filenames with parent path", () => {
    const ranked = rankQuickOpenResults("readme", entries, []);
    const readmeResults = ranked.filter((result) => result.label === "readme.md");
    expect(readmeResults).toHaveLength(2);
    expect(readmeResults.map((result) => result.detail).sort()).toEqual([
      "docs",
      "src",
    ]);
  });

  it("includes multi-root paths in ranking", () => {
    const multiRootEntries: QuickOpenFileEntry[] = [
      entry({
        path: "/root-a/notes.md",
        fileName: "notes.md",
        rootRelativePath: "notes.md",
        rootId: "/workspace/root-a",
      }),
      entry({
        path: "/root-b/notes.md",
        fileName: "notes.md",
        rootRelativePath: "notes.md",
        rootId: "/workspace/root-b",
      }),
    ];
    const ranked = rankQuickOpenResults("notes", multiRootEntries, [
      "/root-b/notes.md",
    ]);
    expect(ranked[0]?.entry.rootId).toBe("/workspace/root-b");
    const details = ranked.map((result) => result.detail).sort();
    expect(details).toEqual(["root-a", "root-b"]);
  });
});

describe("formatQuickOpenLabel", () => {
  it("shows root name for duplicate basenames at workspace root", () => {
    const file = entry({
      path: "/workspace/root-a/notes.md",
      fileName: "notes.md",
      rootRelativePath: "notes.md",
      rootId: "/workspace/root-a",
    });
    const { detail } = formatQuickOpenLabel(file, new Set(["notes.md"]));
    expect(detail).toBe("root-a");
  });

  it("shows parent directory for duplicate basenames", () => {
    const file = entry({
      path: "/ws/a/foo.md",
      fileName: "foo.md",
      rootRelativePath: "projects/a/foo.md",
    });
    const { detail } = formatQuickOpenLabel(file, new Set(["foo.md"]));
    expect(detail).toBe("projects/a");
  });

  it("shows root-relative path for unique basenames", () => {
    const file = entry({
      path: "/ws/unique.md",
      fileName: "unique.md",
      rootRelativePath: "docs/unique.md",
    });
    const { label, detail } = formatQuickOpenLabel(file, new Set());
    expect(label).toBe("unique.md");
    expect(detail).toBe("docs/unique.md");
  });
});
