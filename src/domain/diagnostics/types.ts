/**
 * Shared diagnostic + fix-proposal shapes (SUITE-01 / W3).
 * SUITE-04/05/06 MUST import these — do not invent parallel top-level unions.
 */

/** `info` is for non-blocking notes (e.g. `.invalid` host without DNS). */
export type DiagnosticSeverity = "error" | "warning" | "info";

/** Producer family — discriminates {@link Diagnostic}. */
export type DiagnosticCategory = "link" | "structure" | "unclosed" | "preview";

/** 1-based line/column in the source buffer. */
export interface DiagnosticPosition {
  readonly line: number;
  readonly column: number;
}

/**
 * Inclusive start / exclusive end span (1-based positions).
 * When omitted on a diagnostic, UI may highlight the whole primary line.
 */
export interface DiagnosticRange {
  readonly start: DiagnosticPosition;
  readonly end: DiagnosticPosition;
}

export type FixProposalMode = "autofix" | "suggest";

/** Single buffer replacement applied when the user confirms a fix. */
export interface TextEdit {
  readonly range: DiagnosticRange;
  readonly newText: string;
}

/**
 * Hybrid fix proposal (SUITE-06 fills producers).
 * - `autofix` — unambiguous safe edit (closers, clear missing `)`/`]`)
 * - `suggest` — style/structure/URL rewrite; never silent
 */
export interface FixProposal {
  readonly id: string;
  readonly mode: FixProposalMode;
  readonly title: string;
  readonly description?: string;
  readonly edits: readonly TextEdit[];
}

interface DiagnosticBase {
  readonly id: string;
  readonly severity: DiagnosticSeverity;
  /** 1-based primary navigate line. */
  readonly line: number;
  readonly range?: DiagnosticRange;
  /** Stable machine code for i18n lookup (key-ready). */
  readonly code: string;
  /** Fallback English for tests/logs; UI prefers `code` + i18n. */
  readonly message: string;
  readonly fix?: FixProposal;
}

/** Link / image / anchor / scheme diagnostics (SUITE-05). */
export interface LinkCategoryDiagnostic extends DiagnosticBase {
  readonly category: "link";
  readonly kind: string;
  readonly href?: string;
  readonly resolvedPath?: string;
}

/** Structure / formatting lint (SUITE-04 from `08`). */
export interface StructureDiagnostic extends DiagnosticBase {
  readonly category: "structure";
  readonly kind: string;
}

export type UnclosedDiagnosticKind = "code-fence" | "html-comment" | "math-block";

/** Unclosed fence / HTML comment / `$$` math (SUITE-04 from `09`–`11`). */
export interface UnclosedDiagnostic extends DiagnosticBase {
  readonly category: "unclosed";
  readonly kind: UnclosedDiagnosticKind;
}

/** Preview pipeline / render errors surfaced in Problems. */
export interface PreviewDiagnostic extends DiagnosticBase {
  readonly category: "preview";
  readonly kind: string;
}

export type Diagnostic =
  LinkCategoryDiagnostic | StructureDiagnostic | UnclosedDiagnostic | PreviewDiagnostic;

export function isDiagnostic(value: unknown): value is Diagnostic {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== "string" || candidate.id.length === 0) {
    return false;
  }
  if (
    candidate.severity !== "error" &&
    candidate.severity !== "warning" &&
    candidate.severity !== "info"
  ) {
    return false;
  }
  if (
    typeof candidate.line !== "number" ||
    !Number.isInteger(candidate.line) ||
    candidate.line < 1
  ) {
    return false;
  }
  if (typeof candidate.code !== "string" || candidate.code.length === 0) {
    return false;
  }
  if (typeof candidate.message !== "string") {
    return false;
  }
  const category = candidate.category;
  if (
    category !== "link" &&
    category !== "structure" &&
    category !== "unclosed" &&
    category !== "preview"
  ) {
    return false;
  }
  if (typeof candidate.kind !== "string" || candidate.kind.length === 0) {
    return false;
  }
  if (category === "unclosed") {
    return (
      candidate.kind === "code-fence" ||
      candidate.kind === "html-comment" ||
      candidate.kind === "math-block"
    );
  }
  return true;
}

export function isFixProposal(value: unknown): value is FixProposal {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== "string" || candidate.id.length === 0) {
    return false;
  }
  if (candidate.mode !== "autofix" && candidate.mode !== "suggest") {
    return false;
  }
  if (typeof candidate.title !== "string") {
    return false;
  }
  if (!Array.isArray(candidate.edits)) {
    return false;
  }
  return candidate.edits.every((edit) => {
    if (edit === null || typeof edit !== "object") {
      return false;
    }
    const e = edit as Record<string, unknown>;
    return typeof e.newText === "string" && isDiagnosticRange(e.range);
  });
}

function isDiagnosticPosition(value: unknown): value is DiagnosticPosition {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const p = value as Record<string, unknown>;
  return (
    typeof p.line === "number" &&
    Number.isInteger(p.line) &&
    p.line >= 1 &&
    typeof p.column === "number" &&
    Number.isInteger(p.column) &&
    p.column >= 1
  );
}

function isDiagnosticRange(value: unknown): value is DiagnosticRange {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const r = value as Record<string, unknown>;
  return isDiagnosticPosition(r.start) && isDiagnosticPosition(r.end);
}
