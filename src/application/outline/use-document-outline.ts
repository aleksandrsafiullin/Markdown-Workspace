import { useEffect, useMemo, useRef, useState } from "react";
import {
  flattenOutlineTree,
  parseDocumentOutline,
  type OutlineFlatRow,
  type OutlineNode,
} from "../../domain/outline/document-outline";

const DEFAULT_DEBOUNCE_MS = 200;

interface OutlineSnapshot {
  readonly documentId: string;
  readonly content: string;
  readonly outline: OutlineNode[];
}

export interface UseDocumentOutlineResult {
  readonly outline: OutlineNode[];
  readonly rows: OutlineFlatRow[];
  readonly isStale: boolean;
}

export function useDocumentOutline(
  documentId: string | null,
  content: string,
  debounceMs = DEFAULT_DEBOUNCE_MS,
): UseDocumentOutlineResult {
  const [snapshot, setSnapshot] = useState<OutlineSnapshot | null>(null);
  const generationRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (!documentId) {
      return;
    }

    timerRef.current = setTimeout(() => {
      if (generation !== generationRef.current) {
        return;
      }
      setSnapshot({
        documentId,
        content,
        outline: parseDocumentOutline(content),
      });
    }, debounceMs);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [content, debounceMs, documentId]);

  const outline = useMemo(() => {
    if (!documentId) {
      return [];
    }
    if (snapshot?.documentId === documentId) {
      return snapshot.outline;
    }
    return [];
  }, [documentId, snapshot]);

  const rows = useMemo(() => flattenOutlineTree(outline), [outline]);
  const isStale = Boolean(
    documentId &&
    (snapshot?.documentId !== documentId || snapshot?.content !== content),
  );

  return { outline, rows, isStale };
}
