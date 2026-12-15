import {
  analyzeStructureDiagnostics,
  LARGE_FILE_CHAR_THRESHOLD,
  type StructureDiagnosticsWorkerInMessage,
  type StructureDiagnosticsWorkerOutMessage,
} from "../../domain/diagnostics/structure-diagnostics";
import type { Diagnostic } from "../../domain/diagnostics/types";

export { LARGE_FILE_CHAR_THRESHOLD };

export interface StructureDiagnosticsScanRequest {
  readonly documentId: string;
  readonly text: string;
  readonly signal?: AbortSignal;
  /** Bypass soft-large pause (user-triggered scan). */
  readonly force?: boolean;
}

export interface StructureDiagnosticsScanResult {
  readonly documentId: string;
  readonly generation: number;
  readonly diagnostics: readonly Diagnostic[];
  /** True when scan was skipped due to LARGE_FILE_CHAR_THRESHOLD. */
  readonly paused: boolean;
}

type AnalyzeWorker = Worker & {
  postMessage(message: StructureDiagnosticsWorkerInMessage): void;
};

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function analyzeViaWorker(
  worker: AnalyzeWorker,
  request: {
    readonly version: number;
    readonly documentId: string;
    readonly text: string;
  },
): Promise<readonly Diagnostic[]> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<StructureDiagnosticsWorkerOutMessage>) => {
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
        reject(new Error(message.error ?? "analyze-failed"));
        return;
      }
      resolve(message.diagnostics ?? []);
    };
    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error instanceof Error ? event.error : new Error("worker-failed"));
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({
      type: "analyze",
      version: request.version,
      documentId: request.documentId,
      text: request.text,
    });
  });
}

export class StructureDiagnosticsService {
  private generation = 0;
  private activeAbort: AbortController | null = null;
  private worker: AnalyzeWorker | null | undefined;

  constructor(private readonly preferWorker = true) {}

  cancel(): void {
    this.generation += 1;
    this.activeAbort?.abort();
    this.activeAbort = null;
  }

  async scan(
    request: StructureDiagnosticsScanRequest,
  ): Promise<StructureDiagnosticsScanResult | null> {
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
      if (!request.force && request.text.length > LARGE_FILE_CHAR_THRESHOLD) {
        if (generation !== this.generation || abortController.signal.aborted) {
          return null;
        }
        return {
          documentId: request.documentId,
          generation,
          diagnostics: [],
          paused: true,
        };
      }

      if (abortController.signal.aborted) {
        throw abortError();
      }

      const diagnostics = await this.analyze(
        generation,
        request.documentId,
        request.text,
      );

      if (generation !== this.generation || abortController.signal.aborted) {
        return null;
      }

      return {
        documentId: request.documentId,
        generation,
        diagnostics,
        paused: false,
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

  private async analyze(
    version: number,
    documentId: string,
    text: string,
  ): Promise<readonly Diagnostic[]> {
    const worker = this.getWorker();
    if (!worker) {
      return analyzeStructureDiagnostics(text, { force: true });
    }
    return analyzeViaWorker(worker, { version, documentId, text });
  }

  private getWorker(): AnalyzeWorker | null {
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
        new URL("../../workers/structure-diagnostics.worker.ts", import.meta.url),
        { type: "module" },
      ) as AnalyzeWorker;
    } catch {
      this.worker = null;
    }
    return this.worker;
  }
}

export function createStructureDiagnosticsService(
  preferWorker = true,
): StructureDiagnosticsService {
  return new StructureDiagnosticsService(preferWorker);
}
