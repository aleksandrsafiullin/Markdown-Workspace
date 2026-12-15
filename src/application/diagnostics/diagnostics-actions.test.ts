import { describe, expect, it, vi } from "vitest";
import { exportDiagnosticsBundle } from "./diagnostics-actions";
import type { DiagnosticsPort } from "../ports/diagnostics-port";
import type { DialogPort } from "../ports/dialog-port";

describe("exportDiagnosticsBundle", () => {
  it("cancels when save dialog returns null", async () => {
    const diagnostics = {
      exportBundle: vi.fn(),
    } as unknown as DiagnosticsPort;
    const dialogs = {
      saveFile: vi.fn(async () => null),
    } as unknown as DialogPort;
    const outcome = await exportDiagnosticsBundle({
      diagnostics,
      dialogs,
      includeLogs: true,
    });
    expect(outcome.kind).toBe("cancelled");
    expect(diagnostics.exportBundle).not.toHaveBeenCalled();
  });

  it("exports with includeLogs flag", async () => {
    const diagnostics = {
      exportBundle: vi.fn(async () => ({
        destinationPath: "/tmp/out.zip",
        bytesWritten: 10,
        includeLogs: false,
        memberCount: 4,
      })),
    } as unknown as DiagnosticsPort;
    const dialogs = {
      saveFile: vi.fn(async () => "/tmp/out.zip"),
    } as unknown as DialogPort;
    const outcome = await exportDiagnosticsBundle({
      diagnostics,
      dialogs,
      includeLogs: false,
    });
    expect(outcome.kind).toBe("exported");
    expect(diagnostics.exportBundle).toHaveBeenCalledWith({
      destinationPath: "/tmp/out.zip",
      includeLogs: false,
    });
  });
});
