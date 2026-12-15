import { useEffect, useRef, useState } from "react";
import type { RenderResult } from "../../domain/preview/types";
import { processMarkdown } from "./pipeline/markdown-pipeline";
import type { WorkerInMessage, WorkerOutMessage } from "../../domain/preview/types";

const DEBOUNCE_MS = 200;
/** Bounded wait before abandoning the worker and falling back to main-thread render. */
export const PREVIEW_WORKER_TIMEOUT_MS = 5_000;
/** Bound hung main-thread fallback so loading cannot stick forever. */
export const PREVIEW_MAIN_FALLBACK_TIMEOUT_MS = PREVIEW_WORKER_TIMEOUT_MS;

export interface UsePreviewRenderOptions {
  readonly documentId: string;
  readonly markdown: string;
  readonly showFrontMatter: boolean;
  readonly enabled: boolean;
}

export interface PreviewRenderState {
  readonly result: RenderResult | null;
  readonly isLoading: boolean;
  readonly error: string | null;
}

type MarkdownWorker = Worker & {
  postMessage(message: WorkerInMessage): void;
};

let workerInstance: MarkdownWorker | null = null;

function destroyWorker(): void {
  if (!workerInstance) {
    return;
  }
  try {
    workerInstance.terminate();
  } catch {
    // Ignore terminate failures; drop the reference either way.
  }
  workerInstance = null;
}

function getWorker(): MarkdownWorker | null {
  if (typeof Worker === "undefined") {
    return null;
  }
  if (!workerInstance) {
    workerInstance = new Worker(
      new URL("../../workers/markdown.worker.ts", import.meta.url),
      {
        type: "module",
      },
    ) as MarkdownWorker;
  }
  return workerInstance;
}

/** Test-only: tear down the singleton worker between cases. */
export function resetPreviewWorkerForTests(): void {
  destroyWorker();
}

async function renderOnMainThread(
  markdown: string,
  showFrontMatter: boolean,
  version: number,
  documentId: string,
): Promise<WorkerOutMessage> {
  try {
    const pipelineResult = await processMarkdown(markdown, { showFrontMatter });
    return {
      type: "rendered",
      result: {
        version,
        documentId,
        hast: pipelineResult.hast,
        editableBlocks: pipelineResult.editableBlocks,
        markdown: pipelineResult.markdown,
        frontMatter: pipelineResult.frontMatter,
        sourceMap: pipelineResult.sourceMap,
        renderMs: 0,
      },
    };
  } catch (caught) {
    return {
      type: "error",
      result: {
        version,
        documentId,
        error: caught instanceof Error ? caught.message : "render-failed",
      },
    };
  }
}

export function usePreviewRender(options: UsePreviewRenderOptions): PreviewRenderState {
  const [result, setResult] = useState<RenderResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const versionRef = useRef(0);

  useEffect(() => {
    if (!options.enabled) {
      return;
    }

    let cancelled = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let workerTimeout: ReturnType<typeof setTimeout> | null = null;
    let mainFallbackTimeout: ReturnType<typeof setTimeout> | null = null;
    let activeWorker: MarkdownWorker | null = null;
    let onMessage: ((event: MessageEvent<WorkerOutMessage>) => void) | null = null;
    let onError: ((event: ErrorEvent) => void) | null = null;

    const clearWorkerTimeout = () => {
      if (workerTimeout !== null) {
        clearTimeout(workerTimeout);
        workerTimeout = null;
      }
    };

    const clearMainFallbackTimeout = () => {
      if (mainFallbackTimeout !== null) {
        clearTimeout(mainFallbackTimeout);
        mainFallbackTimeout = null;
      }
    };

    /** Always detach *this* effect's listeners — never rely on stale handlers to self-remove. */
    const detachActiveListeners = () => {
      clearWorkerTimeout();
      if (activeWorker && onMessage) {
        activeWorker.removeEventListener("message", onMessage);
      }
      if (activeWorker && onError) {
        activeWorker.removeEventListener("error", onError);
      }
      onMessage = null;
      onError = null;
      activeWorker = null;
    };

    const applyMessage = (message: WorkerOutMessage, requestVersion: number) => {
      if (cancelled || requestVersion !== versionRef.current) {
        return;
      }
      if (message.type === "error") {
        setError(message.result.error);
        setIsLoading(false);
        return;
      }
      setResult(message.result);
      setError(null);
      setIsLoading(false);
    };

    const fallbackToMainThread = (requestVersion: number) => {
      clearMainFallbackTimeout();
      mainFallbackTimeout = setTimeout(() => {
        mainFallbackTimeout = null;
        if (cancelled || requestVersion !== versionRef.current) {
          return;
        }
        setError("render-timeout");
        setIsLoading(false);
      }, PREVIEW_MAIN_FALLBACK_TIMEOUT_MS);

      void renderOnMainThread(
        options.markdown,
        options.showFrontMatter,
        requestVersion,
        options.documentId,
      ).then((message) => {
        clearMainFallbackTimeout();
        applyMessage(message, requestVersion);
      });
    };

    debounceTimer = setTimeout(() => {
      const version = versionRef.current + 1;
      versionRef.current = version;
      if (cancelled) {
        return;
      }
      setIsLoading(true);
      setError(null);

      try {
        const worker = getWorker();
        if (!worker) {
          fallbackToMainThread(version);
          return;
        }

        activeWorker = worker;

        onMessage = (event: MessageEvent<WorkerOutMessage>) => {
          const message = event.data;
          // Ignore unrelated traffic; do not detach — cleanup owns listener removal.
          if (message.result.documentId !== options.documentId) {
            return;
          }
          if (message.result.version !== version) {
            return;
          }
          detachActiveListeners();
          applyMessage(message, version);
        };

        onError = () => {
          detachActiveListeners();
          destroyWorker();
          if (cancelled || version !== versionRef.current) {
            return;
          }
          fallbackToMainThread(version);
        };

        worker.addEventListener("message", onMessage);
        worker.addEventListener("error", onError);

        workerTimeout = setTimeout(() => {
          detachActiveListeners();
          destroyWorker();
          if (cancelled || version !== versionRef.current) {
            return;
          }
          fallbackToMainThread(version);
        }, PREVIEW_WORKER_TIMEOUT_MS);

        worker.postMessage({
          type: "render",
          request: {
            version,
            documentId: options.documentId,
            markdown: options.markdown,
            showFrontMatter: options.showFrontMatter,
          },
        });
      } catch {
        // Sync construction / postMessage failures never reach onerror/timeout.
        detachActiveListeners();
        destroyWorker();
        if (cancelled || version !== versionRef.current) {
          return;
        }
        fallbackToMainThread(version);
      }
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      detachActiveListeners();
      clearMainFallbackTimeout();
    };
  }, [options.documentId, options.markdown, options.showFrontMatter, options.enabled]);

  return { result, isLoading, error };
}
