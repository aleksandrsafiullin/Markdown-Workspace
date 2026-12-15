import type {
  DiagnosticsExportResult,
  DiagnosticsPreview,
  LogsClearResult,
} from "../../domain/diagnostics/diagnostics-preview";

export interface DiagnosticsPort {
  openLogDirectory(): Promise<void>;
  clearLogs(): Promise<LogsClearResult>;
  preview(): Promise<DiagnosticsPreview>;
  exportBundle(input: {
    readonly destinationPath: string;
    readonly includeLogs: boolean;
  }): Promise<DiagnosticsExportResult>;
}
