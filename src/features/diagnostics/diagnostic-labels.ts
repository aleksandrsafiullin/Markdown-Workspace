import type { LinkDiagnosticKind } from "../../domain/diagnostics/link-diagnostics";
import type { StructureDiagnosticKind } from "../../domain/diagnostics/structure-diagnostics";
import type {
  Diagnostic,
  DiagnosticSeverity,
  UnclosedDiagnosticKind,
} from "../../domain/diagnostics/types";
import type { TranslationKey } from "../../infrastructure/localization/keys";

export function severityLabelKey(severity: DiagnosticSeverity): TranslationKey {
  switch (severity) {
    case "error":
      return "shell.diagnostics.severityError";
    case "warning":
      return "shell.diagnostics.severityWarning";
    case "info":
      return "shell.diagnostics.severityInfo";
  }
}

type Kind = StructureDiagnosticKind | LinkDiagnosticKind | UnclosedDiagnosticKind;
type Label =
  Extract<
    TranslationKey,
    `shell.diagnostics.kind${string}`
  > extends `shell.diagnostics.${infer Name}`
    ? Name
    : never;
type Advice =
  Extract<
    TranslationKey,
    `shell.diagnostics.fix.${string}`
  > extends `shell.diagnostics.fix.${infer Name}`
    ? Name
    : never;

/** Adding a scanner rule requires a localized problem name and next step. */
const labels = {
  "code-fence": ["kindUnclosedFence", "fence"],
  "html-comment": ["kindUnclosedComment", "block"],
  "math-block": ["kindUnclosedMath", "block"],
  "heading-level-jump": ["kindHeadingJump", "heading"],
  "duplicate-heading": ["kindDuplicateHeading", "duplicate"],
  "trailing-whitespace": ["kindTrailingWhitespace", "whitespace"],
  "inconsistent-list-indent": ["kindListIndent", "indent"],
  "suspicious-ordered-list-numbering": ["kindListNumbering", "number"],
  "unmatched-bold": ["kindUnmatchedBold", "emphasis"],
  "unmatched-italic": ["kindUnmatchedItalic", "emphasis"],
  "odd-nested-emphasis": ["kindEmphasis", "emphasis"],
  "orphan-emphasis": ["kindEmphasis", "emphasis"],
  "unclosed-inline-code": ["kindUnclosedInlineCode", "code"],
  "empty-heading": ["kindEmptyHeading", "empty"],
  "heading-missing-space": ["kindHeadingSpace", "space"],
  "invalid-table-delimiter": ["kindTableDelimiter", "separator"],
  "table-column-mismatch": ["kindTableColumns", "columns"],
  "blockquote-interrupted": ["kindQuote", "quote"],
  "mismatched-html-tag": ["kindMismatchedHtmlTag", "html"],
  "unclosed-details": ["kindDetails", "html"],
  "undefined-footnote": ["kindFootnote", "footnote"],
  "duplicate-footnote-definition": ["kindDuplicateDefinition", "definition"],
  "duplicate-reference-definition": ["kindDuplicateDefinition", "definition"],
  missing: ["kindMissing", "missing"],
  "outside-scope": ["kindOutsideScope", "scope"],
  "case-mismatch": ["kindCaseMismatch", "case"],
  "unresolved-anchor": ["kindUnresolvedAnchor", "anchor"],
  "invalid-encoding": ["kindInvalidEncoding", "encoding"],
  "missing-reference": ["kindMissingReference", "reference"],
  "missing-image-ref": ["kindMissingImageRef", "reference"],
  "link-missing-paren": ["kindLinkMissingParen", "paren"],
  "link-missing-bracket": ["kindLinkMissingBracket", "bracket"],
  "image-missing-paren": ["kindImageMissingParen", "paren"],
  "image-missing-bracket": ["kindImageMissingBracket", "bracket"],
  "unterminated-title": ["kindUnterminatedTitle", "title"],
  "invalid-autolink": ["kindInvalidAutolink", "autolink"],
  "blocked-scheme": ["kindBlockedScheme", "unsafe"],
  "unsafe-url": ["kindUnsafeUrl", "unsafe"],
  "suspicious-remote": ["kindSuspiciousRemote", "remote"],
} satisfies Record<Kind, [Label, Advice]>;

export function diagnosticKindLabelKey(diagnostic: Diagnostic): TranslationKey {
  const label = labels[diagnostic.kind as Kind]?.[0] ?? "kindOther";
  return `shell.diagnostics.${label}`;
}

export function diagnosticAdviceKey(
  diagnostic: Diagnostic,
): TranslationKey | undefined {
  const advice = labels[diagnostic.kind as Kind]?.[1];
  if (!advice) return undefined;
  if (diagnostic.fix?.edits.length && (advice === "emphasis" || advice === "code")) {
    return "shell.diagnostics.fix.inline";
  }
  return `shell.diagnostics.fix.${advice}`;
}
