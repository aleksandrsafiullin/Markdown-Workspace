import type { LineEnding } from "../document/types";
import { diffLines, splitDisplayLines, type LineDiffHunk } from "./line-diff";
import { MAX_CONFLICT_DIFF_LINES, MAX_MERGE_CHARS } from "./limits";

export type MergeSegment =
  | { readonly kind: "stable"; readonly text: string }
  | {
      readonly kind: "conflict";
      readonly baseLines: readonly string[];
      readonly localLines: readonly string[];
      readonly diskLines: readonly string[];
    };

export type MergeResult =
  | {
      readonly status: "clean";
      readonly segments: readonly MergeSegment[];
      readonly mergedText: string;
      readonly autoMergedRegionCount: number;
    }
  | {
      readonly status: "conflicts";
      readonly segments: readonly MergeSegment[];
      readonly conflictCount: number;
      readonly autoMergedRegionCount: number;
      /** Best-effort preview with unresolved slots omitted (empty) — not a clean merge. */
      readonly partialText: string;
    }
  | { readonly status: "too_large"; readonly reason: "lines" | "chars" };

export type MergeThreeWayOptions = {
  readonly lineEnding: LineEnding;
};

/** Base-indexed change op (half-open base range; inserts have baseStart === baseEnd). */
export type SideOp = {
  readonly baseStart: number;
  readonly baseEnd: number;
  readonly insertLines: readonly string[];
};

export function serializeMergedLines(
  lines: readonly string[],
  lineEnding: LineEnding,
): string {
  const sep = lineEnding === "crlf" ? "\r\n" : "\n";
  return lines.join(sep);
}

function joinSegmentLines(lines: readonly string[]): string {
  return lines.join("\n");
}

function linesEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Walk Myers `diffLines` hunks into base-indexed ops (D1).
 */
export function opsFromDiffLines(hunks: ReadonlyArray<LineDiffHunk>): SideOp[] {
  const ops: SideOp[] = [];
  let baseIndex = 0;
  let i = 0;

  while (i < hunks.length) {
    const hunk = hunks[i]!;
    if (hunk.kind === "equal") {
      baseIndex += 1;
      i += 1;
      continue;
    }

    const baseStart = baseIndex;
    const insertLines: string[] = [];
    while (i < hunks.length && hunks[i]!.kind !== "equal") {
      const change = hunks[i]!;
      if (change.kind === "remove") {
        baseIndex += 1;
      } else {
        insertLines.push(change.text);
      }
      i += 1;
    }
    ops.push({
      baseStart,
      baseEnd: baseIndex,
      insertLines,
    });
  }

  return ops;
}

/**
 * Overlap for diff3 absorb (D2 + review fix):
 * - Both pure inserts: same boundary only
 * - Insert at i vs range: overlaps when baseStart <= i <= baseEnd
 *   (prevents walk rewind that resurrects deleted base lines)
 * - Two ranges: classic half-open overlap
 */
export function opsOverlap(a: SideOp, b: SideOp): boolean {
  const aInsert = a.baseStart === a.baseEnd;
  const bInsert = b.baseStart === b.baseEnd;

  if (aInsert && bInsert) {
    return a.baseStart === b.baseStart;
  }
  if (aInsert) {
    return b.baseStart <= a.baseStart && a.baseStart <= b.baseEnd;
  }
  if (bInsert) {
    return a.baseStart <= b.baseStart && b.baseStart <= a.baseEnd;
  }
  return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd;
}

function replacementForRegion(
  baseLines: readonly string[],
  regionStart: number,
  regionEnd: number,
  ops: readonly SideOp[],
): string[] {
  if (ops.length === 0) {
    return baseLines.slice(regionStart, regionEnd);
  }

  const out: string[] = [];
  let cursor = regionStart;
  for (const op of ops) {
    if (op.baseStart > cursor) {
      out.push(...baseLines.slice(cursor, op.baseStart));
    }
    out.push(...op.insertLines);
    cursor = op.baseEnd;
  }
  if (cursor < regionEnd) {
    out.push(...baseLines.slice(cursor, regionEnd));
  }
  return out;
}

type EmitRegion =
  | {
      readonly kind: "lines";
      readonly lines: readonly string[];
      readonly auto: boolean;
    }
  | {
      readonly kind: "conflict";
      readonly baseLines: readonly string[];
      readonly localLines: readonly string[];
      readonly diskLines: readonly string[];
    };

/**
 * Two-pointer classic diff3 walk over base-indexed ops.
 */
function walkRegions(
  baseLines: readonly string[],
  localOps: readonly SideOp[],
  diskOps: readonly SideOp[],
): EmitRegion[] {
  const out: EmitRegion[] = [];
  let li = 0;
  let di = 0;
  let pos = 0;

  const emitBase = (from: number, to: number) => {
    if (from < to) {
      out.push({ kind: "lines", lines: baseLines.slice(from, to), auto: false });
    }
  };

  while (li < localOps.length || di < diskOps.length) {
    const loc = localOps[li];
    const disk = diskOps[di];
    const nextStart = Math.min(
      loc?.baseStart ?? Number.POSITIVE_INFINITY,
      disk?.baseStart ?? Number.POSITIVE_INFINITY,
    );

    emitBase(pos, nextStart);
    pos = nextStart;

    // Grow a connected overlapping component starting at nextStart.
    let regionStart = nextStart;
    let regionEnd = nextStart;
    const localIn: SideOp[] = [];
    const diskIn: SideOp[] = [];
    let i = li;
    let j = di;

    const regionAsOp = (): SideOp => ({
      baseStart: regionStart,
      baseEnd: regionEnd,
      insertLines: [],
    });

    const tryAbsorb = (side: "local" | "disk"): boolean => {
      if (side === "local") {
        if (i >= localOps.length) {
          return false;
        }
        const op = localOps[i]!;
        const emptyRegion = localIn.length === 0 && diskIn.length === 0;
        if (emptyRegion ? op.baseStart === regionStart : opsOverlap(op, regionAsOp())) {
          localIn.push(op);
          regionStart = Math.min(regionStart, op.baseStart);
          regionEnd = Math.max(regionEnd, op.baseEnd);
          i += 1;
          return true;
        }
        return false;
      }
      if (j >= diskOps.length) {
        return false;
      }
      const op = diskOps[j]!;
      const emptyRegion = localIn.length === 0 && diskIn.length === 0;
      if (emptyRegion ? op.baseStart === regionStart : opsOverlap(op, regionAsOp())) {
        diskIn.push(op);
        regionStart = Math.min(regionStart, op.baseStart);
        regionEnd = Math.max(regionEnd, op.baseEnd);
        j += 1;
        return true;
      }
      return false;
    };

    // Seed with whichever side starts at nextStart (prefer local if both).
    if (loc && loc.baseStart === regionStart) {
      tryAbsorb("local");
    } else if (disk && disk.baseStart === regionStart) {
      tryAbsorb("disk");
    } else {
      break;
    }

    let grew = true;
    while (grew) {
      grew = tryAbsorb("local") || tryAbsorb("disk");
      // After expanding, retry the other side for newly overlapping ops.
      if (!grew) {
        grew = tryAbsorb("disk") || tryAbsorb("local");
      }
    }

    const localLines = replacementForRegion(baseLines, regionStart, regionEnd, localIn);
    const diskLines = replacementForRegion(baseLines, regionStart, regionEnd, diskIn);
    const baseSlice = baseLines.slice(regionStart, regionEnd);

    if (localIn.length > 0 && diskIn.length === 0) {
      out.push({ kind: "lines", lines: localLines, auto: true });
    } else if (diskIn.length > 0 && localIn.length === 0) {
      out.push({ kind: "lines", lines: diskLines, auto: true });
    } else if (linesEqual(localLines, diskLines)) {
      out.push({ kind: "lines", lines: localLines, auto: true });
    } else {
      out.push({
        kind: "conflict",
        baseLines: baseSlice,
        localLines,
        diskLines,
      });
    }

    pos = regionEnd;
    li = i;
    di = j;
  }

  emitBase(pos, baseLines.length);
  return out;
}

/**
 * Deterministic three-way merge of base / local / disk (P6-05).
 * Reuses Myers `diffLines`; no new dependencies.
 */
export function mergeThreeWay(
  baseText: string,
  localText: string,
  diskText: string,
  options: MergeThreeWayOptions,
): MergeResult {
  const baseLines = splitDisplayLines(baseText);
  const localLineCount = splitDisplayLines(localText).length;
  const diskLineCount = splitDisplayLines(diskText).length;

  if (
    baseLines.length > MAX_CONFLICT_DIFF_LINES ||
    localLineCount > MAX_CONFLICT_DIFF_LINES ||
    diskLineCount > MAX_CONFLICT_DIFF_LINES
  ) {
    return { status: "too_large", reason: "lines" };
  }
  if (
    baseText.length > MAX_MERGE_CHARS ||
    localText.length > MAX_MERGE_CHARS ||
    diskText.length > MAX_MERGE_CHARS
  ) {
    return { status: "too_large", reason: "chars" };
  }

  const localOps = opsFromDiffLines(diffLines(baseText, localText));
  const diskOps = opsFromDiffLines(diffLines(baseText, diskText));
  const regions = walkRegions(baseLines, localOps, diskOps);

  const segments: MergeSegment[] = [];
  const mergedLines: string[] = [];
  const partialLines: string[] = [];
  let autoMergedRegionCount = 0;
  let conflictCount = 0;

  for (const region of regions) {
    if (region.kind === "lines") {
      if (region.auto) {
        autoMergedRegionCount += 1;
      }
      if (region.lines.length > 0) {
        segments.push({ kind: "stable", text: joinSegmentLines(region.lines) });
        mergedLines.push(...region.lines);
        partialLines.push(...region.lines);
      } else if (region.auto) {
        // Pure delete still counts as a stable (empty) auto-merged region.
        segments.push({ kind: "stable", text: "" });
      }
    } else {
      conflictCount += 1;
      segments.push({
        kind: "conflict",
        baseLines: region.baseLines,
        localLines: region.localLines,
        diskLines: region.diskLines,
      });
    }
  }

  // Empty-file edge: three empties → one empty stable segment / empty text.
  if (segments.length === 0) {
    segments.push({ kind: "stable", text: "" });
  }

  if (conflictCount === 0) {
    return {
      status: "clean",
      segments,
      mergedText: serializeMergedLines(mergedLines, options.lineEnding),
      autoMergedRegionCount,
    };
  }

  return {
    status: "conflicts",
    segments,
    conflictCount,
    autoMergedRegionCount,
    partialText: serializeMergedLines(partialLines, options.lineEnding),
  };
}
