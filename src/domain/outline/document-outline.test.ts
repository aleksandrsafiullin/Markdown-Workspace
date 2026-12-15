import { describe, expect, it } from "vitest";
import {
  buildOutlineTree,
  findActiveHeadingId,
  flattenOutlineTree,
  normalizeHeadingLevels,
  parseDocumentOutline,
  parseHeadingsFromSource,
} from "./document-outline";

describe("document-outline", () => {
  it("parses ATX headings with trailing markers", () => {
    const headings = parseHeadingsFromSource("# Intro\n## Details ##\n");
    expect(headings).toEqual([
      { level: 1, text: "Intro", line: 1 },
      { level: 2, text: "Details", line: 2 },
    ]);
  });

  it("normalizes skipped heading levels", () => {
    const source = "# One\n#### Four\n";
    const headings = parseHeadingsFromSource(source);
    expect(headings.map((heading) => heading.level)).toEqual([1, 2]);
  });

  it("promotes malformed hierarchy into a valid tree", () => {
    const tree = parseDocumentOutline("# Root\n#### Deep\n## Sibling\n");
    expect(tree).toHaveLength(1);
    expect(tree[0]!.children).toHaveLength(2);
    expect(tree[0]!.children[0]!.level).toBe(2);
    expect(tree[0]!.children[1]!.level).toBe(2);
  });

  it("deduplicates heading ids for repeated text", () => {
    const tree = parseDocumentOutline("# Intro\n## Intro\n# Intro\n");
    const rows = flattenOutlineTree(tree);
    const ids = rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(["intro", "intro-2", "intro-3"]);
  });

  it("ignores headings inside fenced code blocks", () => {
    const source = ["# Real", "```", "# Not a heading", "```", "## Also real"].join(
      "\n",
    );
    const headings = parseHeadingsFromSource(source);
    expect(headings.map((heading) => heading.text)).toEqual(["Real", "Also real"]);
  });

  it("finds the active heading from cursor or scroll line", () => {
    const tree = parseDocumentOutline("# Intro\n## Section\n## Another\n");
    const rows = flattenOutlineTree(tree);
    expect(findActiveHeadingId(rows, 1)).toBe("intro");
    expect(findActiveHeadingId(rows, 2)).toBe("section");
    expect(findActiveHeadingId(rows, 3)).toBe("another");
  });

  it("handles rapid edits incrementally without throwing", () => {
    let latest = parseDocumentOutline("");
    for (let index = 0; index < 50; index += 1) {
      latest = parseDocumentOutline(`# Draft ${index}\n## Note ${index}\n`);
    }
    expect(latest).toHaveLength(1);
    expect(latest[0]!.children).toHaveLength(1);
  });

  it("parses 1000+ headings within a smoke budget", () => {
    const lines = Array.from({ length: 1200 }, (_, index) => {
      const level = (index % 6) + 1;
      return `${"#".repeat(level)} Heading ${index}`;
    });
    const source = lines.join("\n");

    const started = performance.now();
    const tree = parseDocumentOutline(source);
    const elapsed = performance.now() - started;

    expect(flattenOutlineTree(tree)).toHaveLength(1200);
    expect(elapsed).toBeLessThan(500);
  });

  it("normalizes heading levels independently per document section", () => {
    expect(normalizeHeadingLevels([1, 4, 2])).toEqual([1, 2, 2]);
    expect(normalizeHeadingLevels([2, 5])).toEqual([2, 3]);
  });

  it("builds nested children for valid hierarchies", () => {
    const tree = buildOutlineTree([
      { level: 1, text: "Root", line: 1 },
      { level: 2, text: "Child", line: 2 },
      { level: 3, text: "Grandchild", line: 3 },
    ]);
    expect(tree[0]!.children[0]!.children[0]!.text).toBe("Grandchild");
  });
});
