import { describe, expect, it } from "vitest";
import {
  LARGE_FILE_CHAR_THRESHOLD,
  StructureDiagnosticsService,
} from "./structure-diagnostics-service";
import { analyzeStructureDiagnostics } from "../../domain/diagnostics/structure-diagnostics";

// Re-export path check — service imports threshold from domain.
void LARGE_FILE_CHAR_THRESHOLD;

describe("StructureDiagnosticsService", () => {
  it("analyzes on main thread when worker disabled", async () => {
    const service = new StructureDiagnosticsService(false);
    const result = await service.scan({
      documentId: "doc-1",
      text: "# T\n\n```python\nopen\n",
    });
    expect(result).not.toBeNull();
    expect(result?.paused).toBe(false);
    expect(result?.diagnostics).toEqual([
      expect.objectContaining({
        category: "unclosed",
        kind: "code-fence",
        line: 3,
      }),
    ]);
  });

  it("soft-pauses above LARGE_FILE_CHAR_THRESHOLD unless force", async () => {
    const service = new StructureDiagnosticsService(false);
    const huge = `${"a".repeat(LARGE_FILE_CHAR_THRESHOLD + 1)}\n**x\n`;
    const paused = await service.scan({
      documentId: "doc-1",
      text: huge,
    });
    expect(paused?.paused).toBe(true);
    expect(paused?.diagnostics).toEqual([]);

    const forced = await service.scan({
      documentId: "doc-1",
      text: huge,
      force: true,
    });
    expect(forced?.paused).toBe(false);
    expect(forced?.diagnostics.some((d) => d.kind === "unmatched-bold")).toBe(true);
  });

  it("drops stale results when a newer scan starts", async () => {
    const service = new StructureDiagnosticsService(false);
    const firstPromise = service.scan({
      documentId: "doc-1",
      text: "**open\n",
    });
    const second = await service.scan({
      documentId: "doc-1",
      text: "# ok\n",
    });
    const first = await firstPromise;
    expect(first).toBeNull();
    expect(second?.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("matches domain analyzer output for the same buffer", async () => {
    const text = "<details>\nbody\n";
    const service = new StructureDiagnosticsService(false);
    const result = await service.scan({ documentId: "d", text });
    expect(result?.diagnostics).toEqual(analyzeStructureDiagnostics(text));
  });
});
