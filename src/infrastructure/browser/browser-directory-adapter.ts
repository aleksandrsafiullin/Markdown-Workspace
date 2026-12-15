import type { DirectoryPort } from "../../application/ports/directory-port";
import { isOpenableTextDocumentName } from "../../domain/document/svg-filename";
import type {
  DirectoryListing,
  DirectoryNode,
  ListDirectoryPageRequest,
} from "../../domain/workspace/directory";
import { createEmptyDirectoryListing } from "../../domain/workspace/directory";
import { isWebFsPath } from "./web-fs-path";
import {
  webFsHandleStore,
  type WebFsEntry,
  type WebFsHandleStore,
} from "./web-fs-handle-store";

export interface BrowserDirectoryAdapterOptions {
  readonly handleStore?: WebFsHandleStore;
}

function toDirectoryNode(entry: WebFsEntry): DirectoryNode {
  return {
    id: entry.path,
    name: entry.name,
    isDir: entry.kind === "directory",
  };
}

/**
 * Lists workspace directories from {@link webFsHandleStore}.
 * Text-document-relevant: all directories + Markdown/SVG files; full-page MVP (`nextCursor: null`).
 */
export class BrowserDirectoryAdapter implements DirectoryPort {
  private readonly handleStore: WebFsHandleStore;
  private readonly cancelled = new Set<string>();

  constructor(options: BrowserDirectoryAdapterOptions = {}) {
    this.handleStore = options.handleStore ?? webFsHandleStore;
  }

  async listDirectoryPage(
    request: ListDirectoryPageRequest,
  ): Promise<DirectoryListing> {
    const operationId = request.operationId ?? null;
    if (operationId && this.cancelled.has(operationId)) {
      this.cancelled.delete(operationId);
      return { ...createEmptyDirectoryListing(), cancelled: true };
    }

    if (!isWebFsPath(request.path)) {
      return createEmptyDirectoryListing();
    }

    const children = await this.handleStore.listChildren(request.path);
    if (operationId && this.cancelled.has(operationId)) {
      this.cancelled.delete(operationId);
      return { ...createEmptyDirectoryListing(), cancelled: true };
    }

    const nodes = children
      .filter(
        (entry) => entry.kind === "directory" || isOpenableTextDocumentName(entry.name),
      )
      .map(toDirectoryNode);

    return {
      nodes,
      nextCursor: null,
      cancelled: false,
    };
  }

  async cancelDirectoryListing(operationId: string): Promise<boolean> {
    this.cancelled.add(operationId);
    return true;
  }
}

export const browserDirectoryAdapter = new BrowserDirectoryAdapter();
