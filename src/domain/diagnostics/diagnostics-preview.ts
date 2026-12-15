/** Preview model helpers for diagnostics export (P8-08). */

export interface DiagnosticsPreviewMember {
  readonly id: string;
  readonly label: string;
}

export interface DiagnosticsPreviewLogFile {
  readonly name: string;
  readonly sizeBytes: number;
}

export interface DiagnosticsPreview {
  readonly includedByDefault: readonly DiagnosticsPreviewMember[];
  readonly alwaysExcluded: readonly string[];
  readonly logs: readonly DiagnosticsPreviewLogFile[];
  readonly includeLogsDefault: boolean;
}

export interface DiagnosticsExportResult {
  readonly destinationPath: string;
  readonly bytesWritten: number;
  readonly includeLogs: boolean;
  readonly memberCount: number;
}

export interface LogsClearResult {
  readonly clearedFiles: number;
}

export const DIAGNOSTICS_DEFAULT_ZIP_NAME = "markdown-workspace-diagnostics.zip";

export function formatLogSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
