import { describe, expect, it } from "vitest";
import { analyzeStructureDiagnostics } from "../domain/diagnostics/structure-diagnostics";

/**
 * Worker module smoke: ensure the analyze entry used by
 * structure-diagnostics.worker.ts stays importable and pure.
 */
describe("structure-diagnostics worker entry", () => {
  it("exports analyzable pure function for worker messages", async () => {
    // Dynamic import mirrors worker module graph.
    const mod = await import("../domain/diagnostics/structure-diagnostics");
    expect(typeof mod.analyzeStructureDiagnostics).toBe("function");
    const diags = analyzeStructureDiagnostics("$$\nopen\n");
    expect(diags[0]?.kind).toBe("math-block");
  });
});
