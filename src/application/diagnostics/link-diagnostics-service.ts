import type { PathProbePort } from "../ports/path-probe-port";
import {
  chunkPaths,
  extractLinkCandidates,
  mergeLinkDiagnostics,
  uniqueProbePaths,
  type LinkCandidate,
  type LinkDiagnostic,
  type LinkDiagnosticsWorkerInMessage,
  type LinkDiagnosticsWorkerOutMessage,
  type PathProbeResult,
} from "../../domain/diagnostics/link-diagnostics";

export interface LinkDiagnosticsScanRequest {
  readonly documentId: string;
  readonly text: string;
  readonly documentPath: string | null;
  readonly signal?: AbortSignal;
}

export interface LinkDiagnosticsScanResult {
  readonly documentId: string;
  readonly generation: number;
  readonly diagnostics: readonly LinkDiagnostic[];
}

type ExtractWorker = Worker & {
  postMessage(message: LinkDiagnosticsWorkerInMessage): void;
};

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    signal.addEventListener(
      "abort",
      () => {
        reject(abortError());
      },
      { once: true },
    );
  });
}

function extractOnMain(text: string, documentPath: string | null): LinkCandidate[] {
  return extractLinkCandidates({ text, documentPath });
}

function extractViaWorker(
  worker: ExtractWorker,
  request: {
    readonly version: number;
    readonly documentId: string;
    readonly text: string;
    readonly documentPath: string | null;
  },
): Promise<LinkCandidate[]> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<LinkDiagnosticsWorkerOutMessage>) => {
      const message = event.data;
      if (
        message.version !== request.version ||
        message.documentId !== request.documentId
      ) {
        return;
      }
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      if (message.type === "error") {
        reject(new Error(message.error ?? "extract-failed"));
        return;
      }
      resolve(message.candidates ?? []);
    };
    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error instanceof Error ? event.error : new Error("worker-failed"));
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({
      type: "extract",
      version: request.version,
      documentId: request.documentId,
      text: request.text,
      documentPath: request.documentPath,
    });
  });
}

export class LinkDiagnosticsService {
  private generation = 0;
  private activeAbort: AbortController | null = null;
  private worker: ExtractWorker | null | undefined;

  constructor(
    private readonly probePort: PathProbePort,
    private readonly preferWorker = true,
  ) {}

  cancel(): void {
    this.generation += 1;
    this.activeAbort?.abort();
    this.activeAbort = null;
  }

  async scan(
    request: LinkDiagnosticsScanRequest,
  ): Promise<LinkDiagnosticsScanResult | null> {
    this.activeAbort?.abort();
    const generation = ++this.generation;
    const abortController = new AbortController();
    this.activeAbort = abortController;

    if (request.signal) {
      if (request.signal.aborted) {
        abortController.abort();
      } else {
        request.signal.addEventListener("abort", () => abortController.abort(), {
          once: true,
        });
      }
    }

    try {
      const candidates = await this.extractCandidates(
        generation,
        request.documentId,
        request.text,
        request.documentPath,
      );

      if (generation !== this.generation || abortController.signal.aborted) {
        return null;
      }

      const probeResults = await this.probeAll(
        uniqueProbePaths(candidates),
        abortController.signal,
      );

      if (generation !== this.generation || abortController.signal.aborted) {
        return null;
      }

      return {
        documentId: request.documentId,
        generation,
        diagnostics: mergeLinkDiagnostics(candidates, probeResults, request.text),
      };
    } catch (error) {
      if (isAbortError(error) || generation !== this.generation) {
        return null;
      }
      throw error;
    } finally {
      if (this.activeAbort === abortController) {
        this.activeAbort = null;
      }
    }
  }

  private async extractCandidates(
    version: number,
    documentId: string,
    text: string,
    documentPath: string | null,
  ): Promise<LinkCandidate[]> {
    const worker = this.getWorker();
    if (!worker) {
      return extractOnMain(text, documentPath);
    }
    return extractViaWorker(worker, {
      version,
      documentId,
      text,
      documentPath,
    });
  }

  private getWorker(): ExtractWorker | null {
    if (!this.preferWorker) {
      return null;
    }
    if (this.worker !== undefined) {
      return this.worker;
    }
    if (typeof Worker === "undefined") {
      this.worker = null;
      return null;
    }
    try {
      this.worker = new Worker(
        new URL("../../workers/link-diagnostics.worker.ts", import.meta.url),
        { type: "module" },
      ) as ExtractWorker;
    } catch {
      this.worker = null;
    }
    return this.worker;
  }

  private async probeAll(
    paths: readonly string[],
    signal: AbortSignal,
  ): Promise<PathProbeResult[]> {
    if (paths.length === 0) {
      return [];
    }
    const results: PathProbeResult[] = [];
    for (const chunk of chunkPaths(paths)) {
      if (signal.aborted) {
        throw abortError();
      }
      const batch = await Promise.race([
        this.probePort.probePaths(chunk, signal),
        whenAborted(signal),
      ]);
      results.push(...batch);
    }
    return results;
  }
}

export function createLinkDiagnosticsService(
  probePort: PathProbePort,
  preferWorker = true,
): LinkDiagnosticsService {
  return new LinkDiagnosticsService(probePort, preferWorker);
}
