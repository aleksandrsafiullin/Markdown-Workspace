import { describe, expect, it, vi } from "vitest";
import type { PathProbePort } from "../ports/path-probe-port";
import type { PathProbeResult } from "../../domain/diagnostics/link-diagnostics";
import { LinkDiagnosticsService } from "./link-diagnostics-service";

function createFakeProbe(map: Record<string, PathProbeResult>): PathProbePort {
  return {
    async probePaths(paths) {
      return paths.map(
        (path) =>
          map[path] ?? {
            path,
            status: "missing" as const,
            caseMismatch: false,
          },
      );
    },
  };
}

describe("LinkDiagnosticsService", () => {
  it("extracts, probes unique paths, and merges diagnostics", async () => {
    const probe = createFakeProbe({
      "/workspace/docs/Gone.md": {
        path: "/workspace/docs/Gone.md",
        status: "missing",
        caseMismatch: false,
      },
    });
    const service = new LinkDiagnosticsService(probe, false);
    const result = await service.scan({
      documentId: "doc-1",
      text: "# Title\n\n[a](./Gone.md)\n[b](https://example.com)\n",
      documentPath: "/workspace/docs/note.md",
    });

    expect(result).not.toBeNull();
    expect(result?.diagnostics).toEqual([
      expect.objectContaining({
        kind: "missing",
        href: "./Gone.md",
        line: 3,
      }),
    ]);
  });

  it("drops stale results when a newer scan starts", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let callCount = 0;

    const probe: PathProbePort = {
      async probePaths(paths) {
        callCount += 1;
        if (callCount === 1) {
          await firstGate;
        }
        return paths.map((path) => ({
          path,
          status: "missing" as const,
          caseMismatch: false,
        }));
      },
    };

    const service = new LinkDiagnosticsService(probe, false);
    const firstPromise = service.scan({
      documentId: "doc-1",
      text: "[a](./a.md)\n",
      documentPath: "/workspace/a.md",
    });

    // Allow the first scan to reach the probe gate.
    await Promise.resolve();
    await Promise.resolve();

    const second = await service.scan({
      documentId: "doc-1",
      text: "[b](./b.md)\n",
      documentPath: "/workspace/b.md",
    });

    releaseFirst();
    const first = await firstPromise;

    expect(first).toBeNull();
    expect(second?.diagnostics[0]?.href).toBe("./b.md");
  });

  it("returns empty diagnostics for anchor-only unresolved without probing", async () => {
    const probePaths = vi.fn(async () => []);
    const service = new LinkDiagnosticsService({ probePaths }, false);
    const result = await service.scan({
      documentId: "doc-1",
      text: "[x](#missing)\n",
      documentPath: "/workspace/note.md",
    });
    expect(probePaths).not.toHaveBeenCalled();
    expect(result?.diagnostics).toEqual([
      expect.objectContaining({ kind: "unresolved-anchor" }),
    ]);
  });
});
