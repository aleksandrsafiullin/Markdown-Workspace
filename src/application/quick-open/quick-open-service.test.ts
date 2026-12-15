import { describe, expect, it, vi } from "vitest";
import type { QuickOpenPort } from "../../application/ports/quick-open-port";
import { QuickOpenService } from "./quick-open-service";
import type {
  WorkspaceFileIndexBatch,
  WorkspaceFileIndexRequest,
} from "../../domain/search/quick-open";

class FakeQuickOpenPort implements QuickOpenPort {
  readonly requests: WorkspaceFileIndexRequest[] = [];
  readonly cancelled: string[] = [];
  private readonly batchesByIndexId = new Map<string, WorkspaceFileIndexBatch[]>();

  queueBatches(indexId: string, batches: WorkspaceFileIndexBatch[]): void {
    this.batchesByIndexId.set(indexId, batches);
  }

  async *buildIndex(
    request: WorkspaceFileIndexRequest,
    signal: AbortSignal,
  ): AsyncIterable<WorkspaceFileIndexBatch> {
    this.requests.push(request);
    const batches = this.batchesByIndexId.get(request.indexId) ?? [];
    for (const batch of batches) {
      if (signal.aborted) {
        return;
      }
      yield batch;
    }
  }

  async cancelWorkspaceFileIndex(indexId: string): Promise<boolean> {
    this.cancelled.push(indexId);
    return true;
  }
}

describe("QuickOpenService", () => {
  it("collects index batches for the active build", async () => {
    const port = new FakeQuickOpenPort();
    const service = new QuickOpenService(port);
    const indexId = "00000000-0000-4000-8000-000000000001";
    port.queueBatches(indexId, [
      {
        indexId,
        entries: [
          {
            path: "/ws/readme.md",
            fileName: "readme.md",
            rootRelativePath: "readme.md",
            rootId: "root-1",
          },
        ],
        filesSoFar: 1,
        truncated: false,
      },
    ]);

    const randomUuid = vi.spyOn(crypto, "randomUUID").mockReturnValue(indexId);
    const state = await service.buildIndex(["/ws"]);
    randomUuid.mockRestore();

    expect(port.requests).toHaveLength(1);
    expect(state.status).toBe("ready");
    expect(state.entries).toHaveLength(1);
  });

  it("cancels the active native index", async () => {
    const port = new FakeQuickOpenPort();
    const service = new QuickOpenService(port);
    const indexId = "00000000-0000-4000-8000-000000000099";
    const randomUuid = vi.spyOn(crypto, "randomUUID").mockReturnValue(indexId);

    const pending = service.buildIndex(["/ws"]);
    service.cancelActiveIndex();
    await pending;

    randomUuid.mockRestore();
    expect(port.cancelled).toContain(indexId);
  });
});
