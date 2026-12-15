import type {
  ExportPort,
  ExportStandaloneHtmlRequest,
  ExportStandaloneHtmlResponse,
} from "../../application/ports/export-port";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

class ExportUnavailableError extends Error {
  readonly messageKey = "export.html.errors.desktopOnly";

  constructor() {
    super("export.html.errors.desktopOnly");
    this.name = "ExportUnavailableError";
  }
}

export class TauriExportAdapter implements ExportPort {
  async exportStandaloneHtml(
    request: ExportStandaloneHtmlRequest,
  ): Promise<ExportStandaloneHtmlResponse> {
    if (!isTauri()) {
      throw new ExportUnavailableError();
    }
    return invokeCommand<ExportStandaloneHtmlResponse>("export_standalone_html", {
      request,
    });
  }
}

export const exportAdapter = new TauriExportAdapter();
