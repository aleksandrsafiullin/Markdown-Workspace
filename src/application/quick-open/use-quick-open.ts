import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  rankQuickOpenResults,
  type QuickOpenFileEntry,
  type QuickOpenRankedResult,
} from "../../domain/search/quick-open";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import { quickOpenService, type QuickOpenService } from "./quick-open-store";
import type { QuickOpenIndexStatus } from "./quick-open-service";

export interface UseQuickOpenResult {
  readonly isOpen: boolean;
  readonly query: string;
  readonly status: QuickOpenIndexStatus;
  readonly results: readonly QuickOpenRankedResult[];
  readonly truncated: boolean;
  readonly error: TranslationKey | null;
  readonly focusedIndex: number;
  readonly open: () => void;
  readonly close: () => void;
  readonly setQuery: (query: string) => void;
  readonly setFocusedIndex: (index: number) => void;
  readonly moveFocus: (delta: number) => void;
  readonly openFocused: () => Promise<void>;
  readonly openResult: (result: QuickOpenRankedResult) => Promise<void>;
}

export function useQuickOpen(
  roots: readonly string[] | null,
  recentPaths: readonly string[],
  onOpenPath: (path: string) => Promise<void>,
  service: QuickOpenService = quickOpenService,
): UseQuickOpenResult {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<QuickOpenIndexStatus>("idle");
  const [entries, setEntries] = useState<QuickOpenFileEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [openGeneration, setOpenGeneration] = useState(0);
  const generationRef = useRef(0);

  const setQueryAndResetFocus = useCallback((value: string) => {
    setQuery(value);
    setFocusedIndex(0);
  }, []);

  const results = useMemo(
    () => rankQuickOpenResults(query, entries, recentPaths),
    [entries, query, recentPaths],
  );

  const resolvedFocusedIndex = useMemo(() => {
    if (results.length === 0) {
      return -1;
    }
    if (focusedIndex < 0) {
      return query.trim().length > 0 ? 0 : -1;
    }
    return Math.min(focusedIndex, results.length - 1);
  }, [focusedIndex, query, results.length]);

  const close = useCallback(() => {
    generationRef.current += 1;
    service.cancelActiveIndex();
    setIsOpen(false);
    setQuery("");
    setStatus("idle");
    setEntries([]);
    setTruncated(false);
    setError(null);
    setFocusedIndex(-1);
  }, [service]);

  const open = useCallback(() => {
    setIsOpen(true);
    setQuery("");
    setFocusedIndex(-1);
    setError(null);
    setStatus("loading");
    setEntries([]);
    setTruncated(false);
    setOpenGeneration((value) => value + 1);
  }, []);

  const openResult = useCallback(
    async (result: QuickOpenRankedResult) => {
      const path = result.entry.path;
      close();
      await onOpenPath(path);
    },
    [close, onOpenPath],
  );

  const openFocused = useCallback(async () => {
    if (resolvedFocusedIndex < 0 || resolvedFocusedIndex >= results.length) {
      return;
    }
    await openResult(results[resolvedFocusedIndex]!);
  }, [openResult, resolvedFocusedIndex, results]);

  const moveFocus = useCallback(
    (delta: number) => {
      if (results.length === 0) {
        setFocusedIndex(-1);
        return;
      }
      setFocusedIndex((current) => {
        const start = current < 0 ? (delta > 0 ? -1 : results.length) : current;
        return Math.min(Math.max(0, start + delta), results.length - 1);
      });
    },
    [results.length],
  );

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const generation = ++generationRef.current;
    const abortController = new AbortController();

    void (async () => {
      const indexState = await service.buildIndex(roots, abortController.signal);
      if (generation !== generationRef.current) {
        return;
      }
      setEntries([...indexState.entries]);
      setTruncated(indexState.truncated);
      setStatus(indexState.status);
      if (indexState.error) {
        setError(indexState.error.messageKey as TranslationKey);
      }
      if (indexState.entries.length > 0) {
        setFocusedIndex(0);
      }
    })();

    return () => {
      abortController.abort();
      if (generation === generationRef.current) {
        service.cancelActiveIndex();
      }
    };
  }, [isOpen, openGeneration, roots, service]);

  return {
    isOpen,
    query,
    status,
    results,
    truncated,
    error,
    focusedIndex: resolvedFocusedIndex,
    open,
    close,
    setQuery: setQueryAndResetFocus,
    setFocusedIndex,
    moveFocus,
    openFocused,
    openResult,
  };
}
