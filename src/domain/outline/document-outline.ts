import { assignUniqueSlugs } from "../preview/heading-slug";

export interface OutlineNode {
  readonly id: string;
  readonly level: number;
  readonly text: string;
  readonly line: number;
  readonly children: OutlineNode[];
}

export interface OutlineFlatRow {
  readonly id: string;
  readonly level: number;
  readonly text: string;
  readonly line: number;
  readonly depth: number;
}

interface RawHeading {
  readonly level: number;
  readonly text: string;
  readonly line: number;
}

const ATX_HEADING_PATTERN = /^(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/;
const FENCE_PATTERN = /^(`{3,}|~{3,})/;

export function normalizeHeadingLevels(levels: readonly number[]): number[] {
  const normalized: number[] = [];
  let previousLevel = 0;

  for (const level of levels) {
    let nextLevel = level;
    if (previousLevel > 0 && level > previousLevel + 1) {
      nextLevel = previousLevel + 1;
    }
    normalized.push(nextLevel);
    previousLevel = nextLevel;
  }

  return normalized;
}

export function parseHeadingsFromSource(source: string): RawHeading[] {
  const lines = source.split(/\r?\n/);
  const raw: RawHeading[] = [];
  let inFence = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }

    const match = line.match(ATX_HEADING_PATTERN);
    if (!match) {
      continue;
    }

    const level = match[1]!.length;
    const text = match[2]!.replace(/\s+#+\s*$/, "").trim();
    if (text.length === 0) {
      continue;
    }

    raw.push({ level, text, line: index + 1 });
  }

  const normalizedLevels = normalizeHeadingLevels(raw.map((heading) => heading.level));
  return raw.map((heading, index) => ({
    ...heading,
    level: normalizedLevels[index]!,
  }));
}

export function buildOutlineTree(headings: readonly RawHeading[]): OutlineNode[] {
  if (headings.length === 0) {
    return [];
  }

  const ids = assignUniqueSlugs(headings.map((heading) => ({ text: heading.text })));
  const root: OutlineNode[] = [];
  const stack: OutlineNode[] = [];

  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index]!;
    const node: OutlineNode = {
      id: ids.get(index) ?? `line-${heading.line}`,
      level: heading.level,
      text: heading.text,
      line: heading.line,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1]!.level >= node.level) {
      stack.pop();
    }

    if (stack.length === 0) {
      root.push(node);
    } else {
      stack[stack.length - 1]!.children.push(node);
    }

    stack.push(node);
  }

  return root;
}

export function parseDocumentOutline(source: string): OutlineNode[] {
  return buildOutlineTree(parseHeadingsFromSource(source));
}

export function flattenOutlineTree(
  nodes: readonly OutlineNode[],
  depth = 0,
): OutlineFlatRow[] {
  const rows: OutlineFlatRow[] = [];

  for (const node of nodes) {
    rows.push({
      id: node.id,
      level: node.level,
      text: node.text,
      line: node.line,
      depth,
    });
    rows.push(...flattenOutlineTree(node.children, depth + 1));
  }

  return rows;
}

export function findActiveHeadingId(
  rows: readonly OutlineFlatRow[],
  referenceLine: number,
): string | null {
  if (rows.length === 0 || referenceLine < 1) {
    return null;
  }

  let active: OutlineFlatRow | null = null;
  for (const row of rows) {
    if (row.line <= referenceLine) {
      active = row;
      continue;
    }
    break;
  }

  return active?.id ?? null;
}
