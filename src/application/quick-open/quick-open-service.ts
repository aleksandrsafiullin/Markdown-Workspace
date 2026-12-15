import type { QuickOpenPort } from "../ports/quick-open-port";
import type {
  QuickOpenFileEntry,
  WorkspaceFileIndexFinished,
} from "../../domain/search/quick-open";
import { createWorkspaceFileIndexRequest } from "../../domain/search/quick-open";

export type QuickOpenIndexStatus = "idle" | "loading" | "ready" | "error";

export interface QuickOpenIndexState {
  readonly status: QuickOpenIndexStatus;
  readonly entries: readonly QuickOpenFileEntry[];
  readonly truncated: boolean;
  readonly error: WorkspaceFileIndexFinished["error"] | null;
}

export class QuickOpenService {
  private generation = 0;
  private activeIndexId: string | null = null;
  private activeAbort: AbortController | null = null;

  constructor(private readonly port: QuickOpenPort) {}

  async buildIndex(
    roots: readonly string[] | null,
    externalSignal?: AbortSignal,
  ): Promise<QuickOpenIndexState> {
    this.cancelActiveIndex();
    const generation = ++this.generation;
    const indexId = createIndexId();
    const abortController = new AbortController();
    this.activeIndexId = indexId;
    this.activeAbort = abortController;

    if (externalSignal) {
      if (externalSignal.aborted) {
        abortController.abort();
      } else {
        externalSignal.addEventListener("abort", () => abortController.abort(), {
          once: true,
        });
      }
    }

    const request = createWorkspaceFileIndexRequest(indexId, roots);
    const entries: QuickOpenFileEntry[] = [];
    let truncated = false;

    try {
      for await (const batch of this.port.buildIndex(request, abortController.signal)) {
        if (generation !== this.generation) {
          return {
            status: "idle",
            entries: [],
            truncated: false,
            error: null,
          };
        }
        if (batch.indexId !== indexId) {
          continue;
        }
        entries.push(...batch.entries);
        if (batch.truncated) {
          truncated = true;
        }
      }

      if (generation !== this.generation) {
        return {
          status: "idle",
          entries: [],
          truncated: false,
          error: null,
        };
      }

      return {
        status: "ready",
        entries,
        truncated,
        error: null,
      };
    } catch (error) {
      if (generation !== this.generation || abortController.signal.aborted) {
        return {
          status: "idle",
          entries: [],
          truncated: false,
          error: null,
        };
      }
      const dto =
        typeof error === "object" &&
        error !== null &&
        "dto" in error &&
        typeof (error as { dto?: WorkspaceFileIndexFinished["error"] }).dto === "object"
          ? (error as { dto: NonNullable<WorkspaceFileIndexFinished["error"]> }).dto
          : {
              code: "SEARCH_FAILED" as const,
              messageKey: "shell.quickOpen.error",
              retryable: true,
            };
      return {
        status: "error",
        entries,
        truncated,
        error: dto,
      };
    } finally {
      this.clearActiveIndexIfCurrent(indexId);
    }
  }

  cancelActiveIndex(): void {
    this.generation += 1;
    const indexId = this.activeIndexId;
    this.activeAbort?.abort();
    if (indexId) {
      void this.port.cancelWorkspaceFileIndex(indexId);
    }
    this.activeIndexId = null;
    this.activeAbort = null;
  }

  private clearActiveIndexIfCurrent(indexId: string): void {
    if (this.activeIndexId === indexId) {
      this.activeIndexId = null;
      this.activeAbort = null;
    }
  }
}

function createIndexId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `file-index-${Date.now()}`;
}

export function createQuickOpenService(port: QuickOpenPort): QuickOpenService {
  return new QuickOpenService(port);
}
