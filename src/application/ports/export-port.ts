import type { ExportAssetCopy } from "../../domain/export/asset-plan";

export interface ExportStandaloneHtmlRequest {
  /** Opaque one-use Rust lease bound to `export.html`. */
  readonly leaseId: string;
  /** Complete UTF-8 document. */
  readonly html: string;
  readonly assetCopies: readonly ExportAssetCopy[];
}

export interface ExportStandaloneHtmlResponse {
  readonly canonicalPath: string;
  readonly bytesWritten: number;
  readonly assetsCopied: number;
  /** Machine codes; the frontend maps them to `export.html.warnings.*`. */
  readonly warnings: readonly string[];
}

export interface ExportPort {
  exportStandaloneHtml(
    request: ExportStandaloneHtmlRequest,
  ): Promise<ExportStandaloneHtmlResponse>;
}
