import {
  extractLinkCandidates,
  type LinkDiagnosticsWorkerInMessage,
  type LinkDiagnosticsWorkerOutMessage,
} from "../domain/diagnostics/link-diagnostics";

self.onmessage = (event: MessageEvent<LinkDiagnosticsWorkerInMessage>) => {
  const message = event.data;
  if (message.type !== "extract") {
    return;
  }

  try {
    const candidates = extractLinkCandidates({
      text: message.text,
      documentPath: message.documentPath,
    });
    const response: LinkDiagnosticsWorkerOutMessage = {
      type: "extracted",
      version: message.version,
      documentId: message.documentId,
      candidates,
    };
    self.postMessage(response);
  } catch (error) {
    const response: LinkDiagnosticsWorkerOutMessage = {
      type: "error",
      version: message.version,
      documentId: message.documentId,
      error: error instanceof Error ? error.message : "extract-failed",
    };
    self.postMessage(response);
  }
};

export {};
