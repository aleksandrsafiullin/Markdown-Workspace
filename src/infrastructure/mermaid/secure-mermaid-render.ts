import mermaid from "mermaid";

export type MermaidRenderTheme = "dark" | "default";

export const MERMAID_SOURCE_MAX_CHARS = 64 * 1024;
export const MERMAID_RENDER_TIMEOUT_MS = 5_000;
export const MERMAID_MAX_LINES = 2_048;
export const MERMAID_MAX_LINE_CHARS = 4_096;
export const MERMAID_MAX_STATEMENTS = 1_024;
export const MERMAID_MAX_NODES = 1_000;
export const MERMAID_MAX_EDGES = 1_500;
export const MERMAID_MAX_NESTING = 64;

export type MermaidSourceRejection =
  | "empty"
  | "size"
  | "line-count"
  | "line-length"
  | "statements"
  | "nodes"
  | "edges"
  | "nesting"
  | "configuration"
  | "prototype-pollution";

export type MermaidSourceValidation =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly reason: MermaidSourceRejection };

const CONFIG_DIRECTIVE = /%%\s*\{\s*(?:init|config)\b/i;
const PROTOTYPE_POLLUTION_KEY = /(?:__proto__|\bprototype\b|\bconstructor\b)/i;
const NODE_DECLARATION = /\b[A-Za-z_]\w{0,127}\s*(?=[([{>])/g;
const PARTICIPANT_DECLARATION = /^\s*(?:participant|actor)\s+/gim;
const EDGE_OPERATOR = /(?:-{1,2}>|--+|==+>|-\.->|->>|-->>|~~>)/g;

function maxNestingDepth(source: string): number {
  let depth = 0;
  let maximum = 0;
  for (const character of source) {
    if (character === "(" || character === "[" || character === "{") {
      depth += 1;
      maximum = Math.max(maximum, depth);
    } else if (character === ")" || character === "]" || character === "}") {
      depth = Math.max(0, depth - 1);
    }
  }
  return maximum;
}

/**
 * Fail-closed pre-parse budget shared by preview, export, and print.
 *
 * `Promise.race` cannot interrupt Mermaid's synchronous parser/layout work, so
 * these structural limits are the primary CPU/OOM guard. Counts are deliberately
 * conservative and syntax-agnostic: valid diagrams under the limits proceed;
 * unusually complex input degrades to the existing render-error UI.
 */
export function validateMermaidSource(source: string): MermaidSourceValidation {
  const trimmed = source.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (source.length > MERMAID_SOURCE_MAX_CHARS) {
    return { ok: false, reason: "size" };
  }
  if (CONFIG_DIRECTIVE.test(source)) {
    return { ok: false, reason: "configuration" };
  }
  if (PROTOTYPE_POLLUTION_KEY.test(source)) {
    return { ok: false, reason: "prototype-pollution" };
  }

  const lines = source.split(/\r?\n/);
  if (lines.length > MERMAID_MAX_LINES) {
    return { ok: false, reason: "line-count" };
  }
  if (lines.some((line) => line.length > MERMAID_MAX_LINE_CHARS)) {
    return { ok: false, reason: "line-length" };
  }

  const statements = source
    .split(/[;\r\n]+/)
    .filter((statement) => statement.trim().length > 0).length;
  if (statements > MERMAID_MAX_STATEMENTS) {
    return { ok: false, reason: "statements" };
  }

  const edges = source.match(EDGE_OPERATOR)?.length ?? 0;
  if (edges > MERMAID_MAX_EDGES) {
    return { ok: false, reason: "edges" };
  }

  const nodes =
    (source.match(NODE_DECLARATION)?.length ?? 0) +
    (source.match(PARTICIPANT_DECLARATION)?.length ?? 0);
  if (nodes > MERMAID_MAX_NODES) {
    return { ok: false, reason: "nodes" };
  }
  if (maxNestingDepth(source) > MERMAID_MAX_NESTING) {
    return { ok: false, reason: "nesting" };
  }
  return { ok: true, source: trimmed };
}

function deterministicConfig(theme: MermaidRenderTheme) {
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    theme,
  };
}

let renderQueue: Promise<void> = Promise.resolve();
let rendererQuarantined = false;

async function renderWithinBudget(
  renderId: string,
  source: string,
  theme: MermaidRenderTheme,
): Promise<{ readonly svg: string } | null> {
  // Mermaid is a singleton. Reset a complete, source-independent config before
  // every render and restore the default afterwards so preview/export/print do
  // not inherit theme or configuration from one another.
  mermaid.initialize(deterministicConfig(theme));
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let renderPromise: Promise<{ readonly svg: string }> | null = null;
  let didTimeout = false;
  try {
    // This timer is best-effort for asynchronous Mermaid work. It cannot cancel
    // synchronous parsing/layout; validateMermaidSource is the enforceable bound.
    renderPromise = Promise.resolve(mermaid.render(renderId, source));
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        didTimeout = true;
        rendererQuarantined = true;
        reject(new Error("mermaid-render-timeout"));
      }, MERMAID_RENDER_TIMEOUT_MS);
    });
    return await Promise.race([renderPromise, timeoutPromise]);
  } catch {
    return null;
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
    if (didTimeout && renderPromise) {
      // Promise.race cannot cancel the underlying render. Quarantine the shared
      // Mermaid singleton until that work settles so a late completion cannot
      // overlap or inherit configuration from another preview/export/print.
      void renderPromise.then(
        () => {
          mermaid.initialize(deterministicConfig("default"));
          rendererQuarantined = false;
        },
        () => {
          mermaid.initialize(deterministicConfig("default"));
          rendererQuarantined = false;
        },
      );
    } else {
      mermaid.initialize(deterministicConfig("default"));
    }
  }
}

export async function renderMermaidSecurely(
  renderId: string,
  source: string,
  theme: MermaidRenderTheme,
): Promise<{ readonly svg: string } | null> {
  const validated = validateMermaidSource(source);
  if (!validated.ok) {
    return null;
  }

  const operation = renderQueue.then(() => {
    if (rendererQuarantined) {
      return null;
    }
    return renderWithinBudget(renderId, validated.source, theme);
  });
  renderQueue = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}
