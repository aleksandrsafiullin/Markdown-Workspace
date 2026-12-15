import type { FileOperationResult } from "../../domain/workspace/file-operations";

export interface FileOperationsPort {
  createFile(parentPath: string, name: string): Promise<FileOperationResult>;
  createFolder(parentPath: string, name: string): Promise<FileOperationResult>;
  renamePath(path: string, newName: string): Promise<FileOperationResult>;
  movePath(sourcePath: string, destinationDir: string): Promise<FileOperationResult>;
  duplicatePath(path: string): Promise<FileOperationResult>;
  trashPath(path: string): Promise<FileOperationResult>;
}
