import type { DialogPort } from "../ports/dialog-port";
import type { DiagnosticsPort } from "../ports/diagnostics-port";
import {
  DIAGNOSTICS_DEFAULT_ZIP_NAME,
  type DiagnosticsExportResult,
  type DiagnosticsPreview,
  type LogsClearResult,
} from "../../domain/diagnostics/diagnostics-preview";

export type DiagnosticsExportOutcome =
  | { readonly kind: "cancelled" }
  | { readonly kind: "exported"; readonly result: DiagnosticsExportResult }
  | { readonly kind: "failed"; readonly error: unknown };

export async function openDiagnosticsLogDirectory(
  port: DiagnosticsPort,
): Promise<void> {
  await port.openLogDirectory();
}

export async function clearDiagnosticsLogs(
  port: DiagnosticsPort,
): Promise<LogsClearResult> {
  return port.clearLogs();
}

export async function previewDiagnostics(
  port: DiagnosticsPort,
): Promise<DiagnosticsPreview> {
  return port.preview();
}

export async function exportDiagnosticsBundle(deps: {
  readonly diagnostics: DiagnosticsPort;
  readonly dialogs: DialogPort;
  readonly includeLogs: boolean;
  readonly saveDialogTitle?: string;
}): Promise<DiagnosticsExportOutcome> {
  const chosen = await deps.dialogs.saveFile({
    title: deps.saveDialogTitle,
    defaultName: DIAGNOSTICS_DEFAULT_ZIP_NAME,
    filters: [{ name: "ZIP", extensions: ["zip"] }],
  });
  if (chosen === null) {
    return { kind: "cancelled" };
  }
  try {
    const result = await deps.diagnostics.exportBundle({
      destinationPath: chosen,
      includeLogs: deps.includeLogs,
    });
    return { kind: "exported", result };
  } catch (error) {
    return { kind: "failed", error };
  }
}
