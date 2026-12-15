import type { DiagnosticsPort } from "../../application/ports/diagnostics-port";
import type {
  DiagnosticsExportResult,
  DiagnosticsPreview,
  LogsClearResult,
} from "../../domain/diagnostics/diagnostics-preview";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

class DiagnosticsUnavailableError extends Error {
  readonly messageKey = "settings.privacy.diagnosticsDesktopOnly";

  constructor() {
    super("settings.privacy.diagnosticsDesktopOnly");
    this.name = "DiagnosticsUnavailableError";
  }
}

export class TauriDiagnosticsAdapter implements DiagnosticsPort {
  async openLogDirectory(): Promise<void> {
    if (!isTauri()) {
      throw new DiagnosticsUnavailableError();
    }
    await invokeCommand<void>("logs_open_directory");
  }

  async clearLogs(): Promise<LogsClearResult> {
    if (!isTauri()) {
      throw new DiagnosticsUnavailableError();
    }
    return invokeCommand<LogsClearResult>("logs_clear");
  }

  async preview(): Promise<DiagnosticsPreview> {
    if (!isTauri()) {
      throw new DiagnosticsUnavailableError();
    }
    return invokeCommand<DiagnosticsPreview>("diagnostics_preview");
  }

  async exportBundle(input: {
    readonly destinationPath: string;
    readonly includeLogs: boolean;
  }): Promise<DiagnosticsExportResult> {
    if (!isTauri()) {
      throw new DiagnosticsUnavailableError();
    }
    return invokeCommand<DiagnosticsExportResult>("diagnostics_export_bundle", {
      request: {
        destinationPath: input.destinationPath,
        includeLogs: input.includeLogs,
      },
    });
  }
}

export const diagnosticsAdapter = new TauriDiagnosticsAdapter();
