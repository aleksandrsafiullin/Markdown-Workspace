import type { FileOperationsPort } from "../../application/ports/file-operations-port";
import type { FileOperationResult } from "../../domain/workspace/file-operations";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export class TauriFileOperationsAdapter implements FileOperationsPort {
  async createFile(parentPath: string, name: string): Promise<FileOperationResult> {
    if (!isTauri()) {
      throw new Error("File operations require the desktop runtime.");
    }
    return invokeCommand<FileOperationResult>("create_file", { parentPath, name });
  }

  async createFolder(parentPath: string, name: string): Promise<FileOperationResult> {
    if (!isTauri()) {
      throw new Error("File operations require the desktop runtime.");
    }
    return invokeCommand<FileOperationResult>("create_folder", { parentPath, name });
  }

  async renamePath(path: string, newName: string): Promise<FileOperationResult> {
    if (!isTauri()) {
      throw new Error("File operations require the desktop runtime.");
    }
    return invokeCommand<FileOperationResult>("rename_path", { path, newName });
  }

  async movePath(
    sourcePath: string,
    destinationDir: string,
  ): Promise<FileOperationResult> {
    if (!isTauri()) {
      throw new Error("File operations require the desktop runtime.");
    }
    return invokeCommand<FileOperationResult>("move_path", {
      sourcePath,
      destinationDir,
    });
  }

  async duplicatePath(path: string): Promise<FileOperationResult> {
    if (!isTauri()) {
      throw new Error("File operations require the desktop runtime.");
    }
    return invokeCommand<FileOperationResult>("duplicate_path", { path });
  }

  async trashPath(path: string): Promise<FileOperationResult> {
    if (!isTauri()) {
      throw new Error("File operations require the desktop runtime.");
    }
    return invokeCommand<FileOperationResult>("trash_path", { path });
  }
}

export const fileOperationsAdapter = new TauriFileOperationsAdapter();
