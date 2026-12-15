import {
  analyzeStructureDiagnostics,
  type StructureDiagnosticsWorkerInMessage,
  type StructureDiagnosticsWorkerOutMessage,
} from "../domain/diagnostics/structure-diagnostics";

self.onmessage = (event: MessageEvent<StructureDiagnosticsWorkerInMessage>) => {
  const message = event.data;
  if (message.type !== "analyze") {
    return;
  }

  try {
    const diagnostics = analyzeStructureDiagnostics(message.text, { force: true });
    const response: StructureDiagnosticsWorkerOutMessage = {
      type: "analyzed",
      version: message.version,
      documentId: message.documentId,
      diagnostics,
    };
    self.postMessage(response);
  } catch (error) {
    const response: StructureDiagnosticsWorkerOutMessage = {
      type: "error",
      version: message.version,
      documentId: message.documentId,
      error: error instanceof Error ? error.message : "analyze-failed",
    };
    self.postMessage(response);
  }
};

export {};
