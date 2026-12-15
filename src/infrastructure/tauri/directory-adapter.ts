import type { DirectoryPort } from "../../application/ports/directory-port";
import type {
  DirectoryListing,
  ListDirectoryPageRequest,
} from "../../domain/workspace/directory";
import {
  clampDirectoryPageSize,
  createEmptyDirectoryListing,
} from "../../domain/workspace/directory";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export class TauriDirectoryAdapter implements DirectoryPort {
  async listDirectoryPage(
    request: ListDirectoryPageRequest,
  ): Promise<DirectoryListing> {
    if (!isTauri()) {
      return createEmptyDirectoryListing();
    }

    return invokeCommand<DirectoryListing>("list_directory_page_command", {
      request: {
        path: request.path,
        cursor: request.cursor ?? null,
        pageSize: clampDirectoryPageSize(request.pageSize),
        operationId: request.operationId ?? null,
        showHidden: request.showHidden ?? false,
      },
    });
  }

  async cancelDirectoryListing(operationId: string): Promise<boolean> {
    if (!isTauri()) {
      return false;
    }
    return invokeCommand<boolean>("cancel_directory_listing", { operationId });
  }
}

export const directoryAdapter = new TauriDirectoryAdapter();
