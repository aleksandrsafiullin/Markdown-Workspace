import { useCallback, useEffect, useRef, useState } from "react";
import {
  LARGE_FILE_CHAR_THRESHOLD,
  STRUCTURE_DIAGNOSTICS_DEBOUNCE_MS,
} from "../../domain/diagnostics/structure-diagnostics";
import type { Diagnostic } from "../../domain/diagnostics/types";
import { getActiveDocument } from "../../domain/document/document-collection";
import { isSvgDocumentRef } from "../../domain/document/svg-filename";
import { useDocumentStore } from "../documents/document-store";
import {
  createStructureDiagnosticsService,
  type StructureDiagnosticsService,
} from "./structure-diagnostics-service";

export type StructureDiagnosticsStatus =
  "idle" | "scanning" | "ready" | "paused" | "error";

export interface UseStructureDiagnosticsResult {
  readonly diagnostics: readonly Diagnostic[];
  readonly status: StructureDiagnosticsStatus;
  readonly error: string | null;
  readonly scanNow: () => void;
}

export interface UseStructureDiagnosticsOptions {
  readonly debounceMs?: number;
}

const defaultService = createStructureDiagnosticsService();

export function useStructureDiagnostics(
  service: StructureDiagnosticsService = defaultService,
  options: UseStructureDiagnosticsOptions = {},
): UseStructureDiagnosticsResult {
  const debounceMs = options.debounceMs ?? STRUCTURE_DIAGNOSTICS_DEBOUNCE_MS;
  const collection = useDocumentStore((state) => state.collection);
  const active = getActiveDocument(collection);

  const [diagnostics, setDiagnostics] = useState<readonly Diagnostic[]>([]);
  const [resultDocumentId, setResultDocumentId] = useState<string | null>(null);
  const [scanStatus, setScanStatus] =
    useState<Exclude<StructureDiagnosticsStatus, "idle" | "paused">>("ready");
  const [error, setError] = useState<string | null>(null);
  const [pauseOverride, setPauseOverride] = useState(false);

  const generationRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const documentId = active?.id ?? null;
  const text = active?.text ?? "";
  const isSvg = Boolean(active && isSvgDocumentRef(active));
  const contentKey = `${documentId ?? ""}::${text}`;
  const [prevContentKey, setPrevContentKey] = useState(contentKey);
  const [prevDocumentId, setPrevDocumentId] = useState(documentId);

  if (prevDocumentId !== documentId) {
    setPrevDocumentId(documentId);
    if (pauseOverride) {
      setPauseOverride(false);
    }
  }

  if (prevContentKey !== contentKey) {
    setPrevContentKey(contentKey);
    setDiagnostics([]);
    setResultDocumentId(null);
    setError(null);
    setScanStatus("ready");
  }

  const isIdle = !documentId || isSvg;
  const isLarge = text.length > LARGE_FILE_CHAR_THRESHOLD;
  const isPaused = !isIdle && isLarge && !pauseOverride;

  const status: StructureDiagnosticsStatus = isIdle
    ? "idle"
    : isPaused
      ? "paused"
      : scanStatus;

  const visibleDiagnostics =
    isIdle || isPaused || resultDocumentId !== documentId ? [] : diagnostics;

  const scanNow = useCallback(() => {
    setPauseOverride(true);
  }, [setPauseOverride]);

  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    service.cancel();

    if (isIdle || isPaused) {
      return;
    }

    timerRef.current = setTimeout(() => {
      if (generation !== generationRef.current) {
        return;
      }

      const abortController = new AbortController();
      abortRef.current = abortController;
      setScanStatus("scanning");
      setError(null);

      void service
        .scan({
          documentId: documentId!,
          text,
          signal: abortController.signal,
          force: pauseOverride,
        })
        .then((result) => {
          if (generation !== generationRef.current) {
            return;
          }
          if (!result || result.documentId !== documentId) {
            return;
          }
          if (result.paused) {
            setDiagnostics([]);
            setResultDocumentId(null);
            setScanStatus("ready");
            return;
          }
          setDiagnostics(result.diagnostics);
          setResultDocumentId(result.documentId);
          setScanStatus("ready");
        })
        .catch((scanError: unknown) => {
          if (generation !== generationRef.current) {
            return;
          }
          setDiagnostics([]);
          setResultDocumentId(null);
          setScanStatus("error");
          setError(
            scanError instanceof Error ? scanError.message : "diagnostics-failed",
          );
        });
    }, debounceMs);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [debounceMs, documentId, isIdle, isPaused, pauseOverride, service, text]);

  return {
    diagnostics: visibleDiagnostics,
    status,
    error: isIdle || isPaused ? null : error,
    scanNow,
  };
}
