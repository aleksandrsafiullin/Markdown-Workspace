import type {
  RenderRequest,
  WorkerInMessage,
  WorkerOutMessage,
} from "../domain/preview/types";
import { processMarkdown } from "../features/preview/pipeline/markdown-pipeline";

async function handleRender(request: RenderRequest): Promise<WorkerOutMessage> {
  const started = performance.now();
  try {
    const result = await processMarkdown(request.markdown, {
      showFrontMatter: request.showFrontMatter,
    });
    return {
      type: "rendered",
      result: {
        version: request.version,
        documentId: request.documentId,
        hast: result.hast,
        editableBlocks: result.editableBlocks,
        markdown: result.markdown,
        frontMatter: result.frontMatter,
        sourceMap: result.sourceMap,
        renderMs: performance.now() - started,
      },
    };
  } catch (error) {
    return {
      type: "error",
      result: {
        version: request.version,
        documentId: request.documentId,
        error: error instanceof Error ? error.message : "render-failed",
      },
    };
  }
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const message = event.data;
  if (message.type !== "render") {
    return;
  }
  void handleRender(message.request).then((response) => {
    self.postMessage(response);
  });
};

export {};
