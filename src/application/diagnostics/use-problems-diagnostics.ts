import { useCallback, useEffect, useMemo, useState } from "react";
import type { Diagnostic } from "../../domain/diagnostics/types";
import { LARGE_FILE_CHAR_THRESHOLD } from "../../domain/diagnostics/link-diagnostics";
import { getActiveDocument } from "../../domain/document/document-collection";
import { useDocumentStore } from "../documents/document-store";
import { useWorkspaceStore } from "../workspace/workspace-store";
import {
  DIAGNOSTICS_STATUS_EVENT,
  useLinkDiagnostics,
  type LinkDiagnosticsStatus,
} from "./use-link-diagnostics";
import {
  useStructureDiagnostics,
  type StructureDiagnosticsStatus,
} from "./use-structure-diagnostics";

export type ProblemsDiagnosticsStatus = LinkDiagnosticsStatus;

export interface UseProblemsDiagnosticsResult {
  readonly diagnostics: readonly Diagnostic[];
  readonly status: ProblemsDiagnosticsStatus;
  readonly error: string | null;
  readonly problemCount: number;
  readonly editableText: string | null;
  readonly addFolder: () => Promise<void>;
  readonly scanNow: () => void;
  /** Drop a diagnostic from the visible list after a successful Apply (stale-proposal guard). */
  readonly discardDiagnostic: (id: string) => void;
}

function mergeStatus(
  link: LinkDiagnosticsStatus,
  structure: StructureDiagnosticsStatus,
): ProblemsDiagnosticsStatus {
  if (link === "idle" && structure === "idle") {
    return "idle";
  }
  if (link === "paused" || structure === "paused") {
    // Soft-large: either side paused means the panel offers Scan now.
    if (link === "paused" && structure === "paused") {
      return "paused";
    }
    if (link === "paused" && structure === "idle") {
      return "paused";
    }
    if (structure === "paused" && link === "idle") {
      return "paused";
    }
  }
  if (link === "error" || structure === "error") {
    return "error";
  }
  if (link === "scanning" || structure === "scanning") {
    return "scanning";
  }
  if (link === "paused" || structure === "paused") {
    return "paused";
  }
  if (link === "idle") {
    // Untitled / unsaved: structure may still be ready.
    return structure;
  }
  if (structure === "idle") {
    return link;
  }
  return "ready";
}

function publishProblemsStatus(detail: {
  readonly brokenCount: number;
  readonly status: ProblemsDiagnosticsStatus;
}): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new CustomEvent(DIAGNOSTICS_STATUS_EVENT, { detail }));
}

function sortDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort((a, b) => {
    if (a.line !== b.line) {
      return a.line - b.line;
    }
    const severityRank = { error: 0, warning: 1, info: 2 } as const;
    const sa = severityRank[a.severity] ?? 3;
    const sb = severityRank[b.severity] ?? 3;
    if (sa !== sb) {
      return sa - sb;
    }
    return a.id.localeCompare(b.id);
  });
}

export function useProblemsDiagnostics(): UseProblemsDiagnosticsResult {
  const active = useDocumentStore((state) => getActiveDocument(state.collection));
  const editableText =
    active &&
    !active.isReadOnly &&
    active.externalChange.kind !== "conflict" &&
    active.externalChange.kind !== "reloading" &&
    active.text.length <= LARGE_FILE_CHAR_THRESHOLD
      ? active.text
      : null;
  const addFolder = useWorkspaceStore((state) => state.addFolder);
  const scopeKey = useWorkspaceStore((state) =>
    state.session.roots
      .filter((root) => root.authorized)
      .map((root) => root.canonicalPath)
      .join("\0"),
  );
  const links = useLinkDiagnostics(undefined, {
    publishStatus: false,
    scanWithoutPath: true,
    scopeKey,
  });
  const structure = useStructureDiagnostics();
  const { scanNow: scanLinks } = links;
  const { scanNow: scanStructure } = structure;
  const [discardedIds, setDiscardedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const mergedRaw = useMemo(() => {
    const combined: Diagnostic[] = [...links.diagnostics, ...structure.diagnostics];
    return sortDiagnostics(combined);
  }, [links.diagnostics, structure.diagnostics]);

  // Clear discard set when underlying scans refresh.
  const scanFingerprint = `${links.diagnostics.map((d) => d.id).join("|")}::${structure.diagnostics.map((d) => d.id).join("|")}`;
  const [prevFingerprint, setPrevFingerprint] = useState(scanFingerprint);
  if (prevFingerprint !== scanFingerprint) {
    setPrevFingerprint(scanFingerprint);
    if (discardedIds.size > 0) {
      setDiscardedIds(new Set());
    }
  }

  const diagnostics = useMemo(
    () => mergedRaw.filter((d) => !discardedIds.has(d.id)),
    [discardedIds, mergedRaw],
  );

  const status = mergeStatus(links.status, structure.status);
  const error = links.error ?? structure.error;
  const problemCount = diagnostics.filter((d) => d.severity !== "info").length;

  const scanNow = useCallback(() => {
    scanLinks();
    scanStructure();
  }, [scanLinks, scanStructure]);

  const discardDiagnostic = useCallback((id: string) => {
    setDiscardedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    publishProblemsStatus({ brokenCount: problemCount, status });
  }, [problemCount, status]);

  useEffect(() => {
    return () => {
      publishProblemsStatus({ brokenCount: 0, status: "idle" });
    };
  }, []);

  return {
    diagnostics,
    status,
    error,
    problemCount,
    editableText,
    addFolder,
    scanNow,
    discardDiagnostic,
  };
}
