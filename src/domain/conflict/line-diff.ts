/**
 * Token Myers diff (display-only).
 * Shared by conflict line comparison (`diffLines`) and unsaved intra-line char diffs.
 * P6-05 may swap internals behind the same `diffLines` export.
 */

export type LineDiffHunk = {
  readonly kind: "equal" | "add" | "remove";
  readonly text: string;
};

export type MyersDiffOptions = {
  /**
   * Hard-abort when Myers edit distance `d` would exceed this value.
   * Omit for a full search (`d <= n + m`) — required for `diffLines`.
   */
  readonly maxD?: number;
};

export type MyersDiffSuccess = {
  readonly hunks: ReadonlyArray<LineDiffHunk>;
};

export type MyersDiffAborted = {
  readonly aborted: true;
};

export type MyersDiffResult = MyersDiffSuccess | MyersDiffAborted;

/** Split on `\n`; strip trailing CR per line (shared with three-way merge). */
export function splitDisplayLines(text: string): string[] {
  return text.split("\n").map((line) => line.replace(/\r$/, ""));
}

/**
 * Compare two texts line-by-line.
 * Split on `\n`; equality and hunk `text` use CR-stripped forms only.
 */
export function diffLines(a: string, b: string): ReadonlyArray<LineDiffHunk> {
  const result = myersDiff(splitDisplayLines(a), splitDisplayLines(b));
  if (isMyersAborted(result)) {
    // Unreachable without maxD; keep hunk shapes as a full replace.
    const aLines = splitDisplayLines(a);
    const bLines = splitDisplayLines(b);
    return [
      ...aLines.map((text) => ({ kind: "remove" as const, text })),
      ...bLines.map((text) => ({ kind: "add" as const, text })),
    ];
  }
  return result.hunks;
}

export function isMyersAborted(result: MyersDiffResult): result is MyersDiffAborted {
  return "aborted" in result && result.aborted === true;
}

/**
 * Generic token Myers over string tokens (lines or code points).
 * When `maxD` is set, abort instead of running the full `d <= n + m` search.
 */
export function myersDiff(
  a: readonly string[],
  b: readonly string[],
  options?: MyersDiffOptions,
): MyersDiffResult {
  const n = a.length;
  const m = b.length;

  if (n === 0 && m === 0) {
    return { hunks: [] };
  }

  // Common prefix / suffix trim for large equal spans.
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) {
    start += 1;
  }
  let aEnd = n;
  let bEnd = m;
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd -= 1;
    bEnd -= 1;
  }

  const aSlice = a.slice(start, aEnd);
  const bSlice = b.slice(start, bEnd);
  const middle = myersCore(aSlice, bSlice, options?.maxD);
  if (isMyersAborted(middle)) {
    return { aborted: true };
  }

  const hunks: LineDiffHunk[] = [];
  for (let i = 0; i < start; i += 1) {
    hunks.push({ kind: "equal", text: a[i]! });
  }
  hunks.push(...middle.hunks);
  for (let i = aEnd; i < n; i += 1) {
    hunks.push({ kind: "equal", text: a[i]! });
  }
  return { hunks: coalesceHunks(hunks) };
}

function myersCore(
  a: readonly string[],
  b: readonly string[],
  maxD: number | undefined,
): MyersDiffResult {
  const n = a.length;
  const m = b.length;

  if (n === 0 && m === 0) {
    return { hunks: [] };
  }
  if (n === 0) {
    return { hunks: b.map((text) => ({ kind: "add" as const, text })) };
  }
  if (m === 0) {
    return { hunks: a.map((text) => ({ kind: "remove" as const, text })) };
  }

  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  v.fill(Number.MIN_SAFE_INTEGER);
  v[offset + 1] = 0;
  const trace: Int32Array[] = [];
  const searchMax = maxD !== undefined ? Math.min(max, maxD) : max;

  for (let d = 0; d <= searchMax; d += 1) {
    trace.push(Int32Array.from(v));
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) {
        x = v[offset + k + 1]!;
      } else {
        x = v[offset + k - 1]! + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        return { hunks: backtrack(a, b, trace, d) };
      }
    }
  }

  if (maxD !== undefined && searchMax < max) {
    return { aborted: true };
  }

  // Unreachable for finite inputs without maxD; fall back to full replace.
  return {
    hunks: [
      ...a.map((text) => ({ kind: "remove" as const, text })),
      ...b.map((text) => ({ kind: "add" as const, text })),
    ],
  };
}

function backtrack(
  a: readonly string[],
  b: readonly string[],
  trace: readonly Int32Array[],
  dFinal: number,
): LineDiffHunk[] {
  const hunks: LineDiffHunk[] = [];
  let x = a.length;
  let y = b.length;
  const offset = a.length + b.length;

  for (let d = dFinal; d > 0; d -= 1) {
    const v = trace[d]!;
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = v[offset + prevK]!;
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      hunks.push({ kind: "equal", text: a[x]! });
    }

    if (d > 0) {
      if (x === prevX) {
        y -= 1;
        hunks.push({ kind: "add", text: b[y]! });
      } else {
        x -= 1;
        hunks.push({ kind: "remove", text: a[x]! });
      }
    }
  }

  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    hunks.push({ kind: "equal", text: a[x]! });
  }
  while (x > 0) {
    x -= 1;
    hunks.push({ kind: "remove", text: a[x]! });
  }
  while (y > 0) {
    y -= 1;
    hunks.push({ kind: "add", text: b[y]! });
  }

  hunks.reverse();
  return hunks;
}

function coalesceHunks(hunks: readonly LineDiffHunk[]): ReadonlyArray<LineDiffHunk> {
  return hunks;
}
