import { useCallback, useEffect, useRef, useState } from "react";
import {
  LARGE_FILE_CHAR_THRESHOLD,
  LINK_DIAGNOSTICS_DEBOUNCE_MS,
  type LinkDiagnostic,
} from "../../domain/diagnostics/link-diagnostics";
import { getActiveDocument } from "../../domain/document/document-collection";
import { isSvgDocumentRef } from "../../domain/document/svg-filename";
import { useDocumentStore } from "../documents/document-store";
import {
  createLinkDiagnosticsService,
  type LinkDiagnosticsService,
} from "./link-diagnostics-service";
import { pathProbeAdapter } from "../../infrastructure/tauri/path-probe-adapter";
import { isWebFsPath } from "../../infrastructure/browser/web-fs-path";

export const DIAGNOSTICS_STATUS_EVENT = "diagnostics-status";

export type LinkDiagnosticsStatus = "idle" | "scanning" | "ready" | "paused" | "error";

export interface DiagnosticsStatusDetail {
  readonly brokenCount: number;
  readonly status: LinkDiagnosticsStatus;
}

export interface UseLinkDiagnosticsResult {
  readonly diagnostics: readonly LinkDiagnostic[];
  readonly status: LinkDiagnosticsStatus;
  readonly error: string | null;
  readonly brokenCount: number;
  readonly scanNow: () => void;
}

const defaultService = createLinkDiagnosticsService(pathProbeAdapter);

function publishDiagnosticsStatus(detail: DiagnosticsStatusDetail): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new CustomEvent(DIAGNOSTICS_STATUS_EVENT, { detail }));
}

export interface UseLinkDiagnosticsOptions {
  readonly debounceMs?: number;
  /** When false, caller owns DIAGNOSTICS_STATUS_EVENT (e.g. merged Problems). */
  readonly publishStatus?: boolean;
  /** Syntax, reference and heading checks do not require a disk location. */
  readonly scanWithoutPath?: boolean;
  /** Recheck relative links as soon as workspace permissions change. */
  readonly scopeKey?: string;
}

export function useLinkDiagnostics(
  service: LinkDiagnosticsService = defaultService,
  debounceMsOrOptions:
    number | UseLinkDiagnosticsOptions = LINK_DIAGNOSTICS_DEBOUNCE_MS,
): UseLinkDiagnosticsResult {
  const debounceMs =
    typeof debounceMsOrOptions === "number"
      ? debounceMsOrOptions
      : (debounceMsOrOptions.debounceMs ?? LINK_DIAGNOSTICS_DEBOUNCE_MS);
  const publishStatus =
    typeof debounceMsOrOptions === "number"
      ? true
      : (debounceMsOrOptions.publishStatus ?? true);
  const { scanWithoutPath = false, scopeKey = "" } =
    typeof debounceMsOrOptions === "number" ? {} : debounceMsOrOptions;

  const collection = useDocumentStore((state) => state.collection);
  const active = getActiveDocument(collection);

  const [diagnostics, setDiagnostics] = useState<readonly LinkDiagnostic[]>([]);
  const [resultDocumentId, setResultDocumentId] = useState<string | null>(null);
  const [scanStatus, setScanStatus] =
    useState<Exclude<LinkDiagnosticsStatus, "idle" | "paused">>("ready");
  const [error, setError] = useState<string | null>(null);
  const [pauseOverride, setPauseOverride] = useState(false);

  const generationRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const documentId = active?.id ?? null;
  const text = active?.text ?? "";
  const path = active?.location?.canonicalPath ?? null;
  const documentPath = path && !isWebFsPath(path) ? path : null;
  const isSvg = Boolean(active && isSvgDocumentRef(active));
  const contentKey = `${documentId ?? ""}::${documentPath ?? ""}::${scopeKey}::${text}`;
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
    // Clear immediately so tab switches never show another doc's findings.
    setDiagnostics([]);
    setResultDocumentId(null);
    setError(null);
    setScanStatus("ready");
  }

  const isUntitled = !documentId || (!documentPath && !scanWithoutPath) || isSvg;
  const isLarge = text.length > LARGE_FILE_CHAR_THRESHOLD;
  const isPaused = !isUntitled && isLarge && !pauseOverride;

  const status: LinkDiagnosticsStatus = isUntitled
    ? "idle"
    : isPaused
      ? "paused"
      : scanStatus;

  const visibleDiagnostics =
    isUntitled || isPaused || resultDocumentId !== documentId ? [] : diagnostics;

  const scanNow = useCallback(() => {
    setPauseOverride(true);
  }, [setPauseOverride]);

  useEffect(() => {
    if (!publishStatus) {
      return;
    }
    if (isUntitled) {
      publishDiagnosticsStatus({ brokenCount: 0, status: "idle" });
      return;
    }
    if (isPaused) {
      publishDiagnosticsStatus({ brokenCount: 0, status: "paused" });
    }
  }, [isPaused, isUntitled, publishStatus]);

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

    if (isUntitled || isPaused) {
      return;
    }

    if (publishStatus) {
      publishDiagnosticsStatus({ brokenCount: 0, status: "scanning" });
    }

    timerRef.current = setTimeout(() => {
      if (generation !== generationRef.current) {
        return;
      }

      const abortController = new AbortController();
      abortRef.current = abortController;
      setScanStatus("scanning");
      setError(null);
      if (publishStatus) {
        publishDiagnosticsStatus({ brokenCount: 0, status: "scanning" });
      }

      void service
        .scan({
          documentId: documentId!,
          text,
          documentPath,
          signal: abortController.signal,
        })
        .then((result) => {
          if (generation !== generationRef.current) {
            return;
          }
          if (!result || result.documentId !== documentId) {
            return;
          }
          setDiagnostics(result.diagnostics);
          setResultDocumentId(result.documentId);
          setScanStatus("ready");
          if (publishStatus) {
            publishDiagnosticsStatus({
              brokenCount: result.diagnostics.filter((d) => d.severity !== "info")
                .length,
              status: "ready",
            });
          }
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
          if (publishStatus) {
            publishDiagnosticsStatus({ brokenCount: 0, status: "error" });
          }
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
  }, [
    debounceMs,
    documentId,
    documentPath,
    isPaused,
    isUntitled,
    pauseOverride,
    publishStatus,
    scopeKey,
    service,
    text,
  ]);

  useEffect(() => {
    if (!publishStatus) {
      return;
    }
    return () => {
      publishDiagnosticsStatus({ brokenCount: 0, status: "idle" });
    };
  }, [publishStatus]);

  return {
    diagnostics: visibleDiagnostics,
    status,
    error: isUntitled || isPaused ? null : error,
    brokenCount: visibleDiagnostics.filter((d) => d.severity !== "info").length,
    scanNow,
  };
}
