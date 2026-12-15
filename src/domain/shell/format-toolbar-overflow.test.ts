import { describe, expect, it } from "vitest";
import {
  FORMAT_TOOLBAR_COLLAPSE_ORDER,
  resolveFormatToolbarOverflow,
  type FormatToolbarOverflowInput,
  type FormatToolbarOverflowResult,
} from "./format-toolbar-overflow";

/** Fully-expanded `.toolbar__format-group` widths (leading sep baked in except emphasis). */
const GROUP_WIDTHS: Readonly<Record<string, number>> = {
  emphasis: 80,
  headings: 140,
  lists: 90,
  insert: 70,
  blocks: 110,
  suite: 160,
};

const FLEX_GAP = 4;
const SEPARATOR_WIDTH = 9;
const OVERFLOW_TRIGGER_WIDTH = 28;

/**
 * All-inline: 650 + 5*4 = 670
 * Collapse suite: 490 + 28 + 20 + 9 = 547
 * Collapse suite+blocks: 380 + 56 + 20 + 18 = 474
 */
const ALL_INLINE_WIDTH = 670;
const AFTER_SUITE_WIDTH = 547;
const AFTER_SUITE_AND_BLOCKS_WIDTH = 474;

const BASE_INPUT: Omit<FormatToolbarOverflowInput, "containerWidth"> = {
  groupWidths: GROUP_WIDTHS,
  overflowTriggerWidth: OVERFLOW_TRIGGER_WIDTH,
  flexGap: FLEX_GAP,
  separatorWidth: SEPARATOR_WIDTH,
};

function resolve(
  containerWidth: number,
  overrides: Partial<FormatToolbarOverflowInput> = {},
): FormatToolbarOverflowResult {
  return resolveFormatToolbarOverflow({
    ...BASE_INPUT,
    containerWidth,
    ...overrides,
  });
}

function naiveSumOnlyCollapse(
  containerWidth: number,
  groupWidths: Readonly<Record<string, number>>,
  overflowTriggerWidth: number,
  collapseOrder: readonly string[],
): FormatToolbarOverflowResult {
  const inline = new Set(collapseOrder);
  const project = (): number => {
    let width = 0;
    for (const id of collapseOrder) {
      width += inline.has(id) ? (groupWidths[id] ?? 0) : overflowTriggerWidth;
    }
    return width;
  };

  for (const id of collapseOrder) {
    if (project() <= containerWidth) {
      break;
    }
    inline.delete(id);
  }

  return {
    inlineGroupIds: collapseOrder.filter((id) => inline.has(id)),
    collapsedGroupIds: collapseOrder.filter((id) => !inline.has(id)),
  };
}

function expectPartition(result: FormatToolbarOverflowResult): void {
  const combined = [...result.inlineGroupIds, ...result.collapsedGroupIds];
  expect(combined).toHaveLength(FORMAT_TOOLBAR_COLLAPSE_ORDER.length);
  expect(new Set(combined).size).toBe(FORMAT_TOOLBAR_COLLAPSE_ORDER.length);
  for (const id of FORMAT_TOOLBAR_COLLAPSE_ORDER) {
    const inInline = result.inlineGroupIds.includes(id);
    const inCollapsed = result.collapsedGroupIds.includes(id);
    expect(inInline && inCollapsed).toBe(false);
    expect(inInline || inCollapsed).toBe(true);
  }
}

describe("FORMAT_TOOLBAR_COLLAPSE_ORDER", () => {
  it("has unique ids, length 6, and the locked RTL sequence", () => {
    expect(FORMAT_TOOLBAR_COLLAPSE_ORDER).toEqual([
      "suite",
      "blocks",
      "insert",
      "lists",
      "headings",
      "emphasis",
    ]);
    expect(FORMAT_TOOLBAR_COLLAPSE_ORDER).toHaveLength(6);
    expect(new Set(FORMAT_TOOLBAR_COLLAPSE_ORDER).size).toBe(6);
  });
});

describe("resolveFormatToolbarOverflow", () => {
  it("keeps every group inline when the container has room for all", () => {
    const result = resolve(ALL_INLINE_WIDTH);
    expect(result.collapsedGroupIds).toEqual([]);
    expect(result.inlineGroupIds).toEqual([
      "emphasis",
      "headings",
      "lists",
      "insert",
      "blocks",
      "suite",
    ]);
    expectPartition(result);
  });

  it("squeezes from the right: suite first, then blocks", () => {
    const suiteOnly = resolve(ALL_INLINE_WIDTH - 1);
    expect(suiteOnly.collapsedGroupIds).toEqual(["suite"]);
    expect(suiteOnly.inlineGroupIds).toEqual([
      "emphasis",
      "headings",
      "lists",
      "insert",
      "blocks",
    ]);
    expectPartition(suiteOnly);

    const suiteAndBlocks = resolve(AFTER_SUITE_WIDTH - 1);
    expect(suiteAndBlocks.collapsedGroupIds).toEqual(["suite", "blocks"]);
    expect(suiteAndBlocks.inlineGroupIds).toEqual([
      "emphasis",
      "headings",
      "lists",
      "insert",
    ]);
    expectPartition(suiteAndBlocks);
    expect(AFTER_SUITE_AND_BLOCKS_WIDTH).toBeLessThan(AFTER_SUITE_WIDTH - 1);
  });

  it("W1: omitting flexGap / separatorWidth picks the wrong collapse set", () => {
    const containerWidth = 540;
    const actual = resolve(containerWidth);
    const naive = naiveSumOnlyCollapse(
      containerWidth,
      GROUP_WIDTHS,
      OVERFLOW_TRIGGER_WIDTH,
      FORMAT_TOOLBAR_COLLAPSE_ORDER,
    );

    expect(actual.collapsedGroupIds).toEqual(["suite", "blocks"]);
    expect(naive.collapsedGroupIds).toEqual(["suite"]);
    expect(actual.collapsedGroupIds).not.toEqual(naive.collapsedGroupIds);

    const omitFlexGap = resolve(containerWidth, { flexGap: 0 });
    expect(omitFlexGap.collapsedGroupIds).toEqual(["suite"]);

    const omitSeparator = resolve(containerWidth, { separatorWidth: 0 });
    expect(omitSeparator.collapsedGroupIds).toEqual(["suite"]);
  });

  it("collapses every group when containerWidth is 0, empty, or tiny", () => {
    const allCollapsed = [...FORMAT_TOOLBAR_COLLAPSE_ORDER];

    for (const containerWidth of [0, Number.NaN, -1, 1]) {
      const result = resolve(containerWidth);
      expect(result.collapsedGroupIds).toEqual(allCollapsed);
      expect(result.inlineGroupIds).toEqual([]);
      expectPartition(result);
    }

    const emptyWidths = resolve(0, { groupWidths: {} });
    expect(emptyWidths.collapsedGroupIds).toEqual(allCollapsed);
    expect(emptyWidths.inlineGroupIds).toEqual([]);
  });

  it("is hysteresis-free: same inputs yield the same outputs", () => {
    const input: FormatToolbarOverflowInput = {
      ...BASE_INPUT,
      containerWidth: 540,
    };
    const first = resolveFormatToolbarOverflow(input);
    const second = resolveFormatToolbarOverflow({ ...input });
    expect(first).toEqual(second);
    expect(first).toEqual(resolveFormatToolbarOverflow(input));
  });

  it("ignores unknown groupWidths keys and treats missing widths as 0", () => {
    const result = resolve(ALL_INLINE_WIDTH, {
      groupWidths: {
        ...GROUP_WIDTHS,
        unknown: 10_000,
      },
    });
    expect(result.inlineGroupIds).not.toContain("unknown");
    expect(result.collapsedGroupIds).not.toContain("unknown");
    expectPartition(result);

    const missingSuite = resolve(ALL_INLINE_WIDTH, {
      groupWidths: {
        emphasis: 80,
        headings: 140,
        lists: 90,
        insert: 70,
        blocks: 110,
      },
    });
    expect(missingSuite.collapsedGroupIds).toEqual([]);
    expect(missingSuite.inlineGroupIds).toContain("suite");
  });
});
