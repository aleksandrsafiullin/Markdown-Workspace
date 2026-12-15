import type { CloseCoordinator } from "../documents/close-coordinator";
import type { DocumentService } from "../documents/document-service";
import type { FileOperationsPort } from "../ports/file-operations-port";
import {
  sessionsAffectedByTrash,
  sessionsBlockingFileOperation,
} from "../../domain/document/file-operation-guard";
import {
  parentDirectory,
  type FileOperationResult,
} from "../../domain/workspace/file-operations";

export interface ClosePromptLabels {
  readonly title: string;
  readonly unsavedMessage: string;
  readonly conflictMessage: string;
}

export interface FileOperationRefreshTarget {
  readonly parentPath: string;
  readonly previousParentPath?: string;
}

export interface CompletedFileOperation {
  readonly result: FileOperationResult;
  readonly refresh: FileOperationRefreshTarget;
}

export class FileOperationsService {
  constructor(
    private readonly fileOps: FileOperationsPort,
    private readonly documents: DocumentService,
    private readonly closeCoordinator: CloseCoordinator,
  ) {}

  async createFile(
    parentPath: string,
    name: string,
  ): Promise<CompletedFileOperation | null> {
    const result = await this.fileOps.createFile(parentPath, name);
    return {
      result,
      refresh: { parentPath: result.parentPath },
    };
  }

  async createFolder(
    parentPath: string,
    name: string,
  ): Promise<CompletedFileOperation | null> {
    const result = await this.fileOps.createFolder(parentPath, name);
    return {
      result,
      refresh: { parentPath: result.parentPath },
    };
  }

  async renamePath(
    path: string,
    newName: string,
    labels: ClosePromptLabels,
  ): Promise<CompletedFileOperation | null> {
    if (!(await this.ensureSafe(path, labels))) {
      return null;
    }
    const result = await this.fileOps.renamePath(path, newName);
    this.documents.applyFileOperationResult(path, result);
    return {
      result,
      refresh: {
        parentPath: result.parentPath,
        previousParentPath: result.parentPath,
      },
    };
  }

  async duplicatePath(path: string): Promise<CompletedFileOperation | null> {
    const result = await this.fileOps.duplicatePath(path);
    return {
      result,
      refresh: { parentPath: result.parentPath },
    };
  }

  async movePath(
    sourcePath: string,
    destinationDir: string,
    labels: ClosePromptLabels,
  ): Promise<CompletedFileOperation | null> {
    if (!(await this.ensureSafe(sourcePath, labels))) {
      return null;
    }
    const result = await this.fileOps.movePath(sourcePath, destinationDir);
    this.documents.applyFileOperationResult(sourcePath, result);
    const sourceParent = result.previousPath
      ? parentDirectory(result.previousPath)
      : parentDirectory(sourcePath);
    return {
      result,
      refresh: {
        parentPath: result.parentPath,
        previousParentPath:
          sourceParent !== result.parentPath ? sourceParent : undefined,
      },
    };
  }

  async trashPath(
    path: string,
    labels: ClosePromptLabels,
  ): Promise<CompletedFileOperation | null> {
    if (!(await this.ensureSafe(path, labels))) {
      return null;
    }
    const affected = sessionsAffectedByTrash(
      this.documents.getCollection().documents,
      path,
    );
    const result = await this.fileOps.trashPath(path);
    for (const session of affected) {
      this.documents.closeDocument(session.id);
    }
    return {
      result,
      refresh: { parentPath: result.parentPath },
    };
  }

  private async ensureSafe(path: string, labels: ClosePromptLabels): Promise<boolean> {
    const blocking = sessionsBlockingFileOperation(
      this.documents.getCollection().documents,
      path,
      "tree",
    );
    for (const session of blocking) {
      const allowed = await this.closeCoordinator.requestCloseTab(
        this.documents,
        session.id,
        labels,
        { armReopen: false },
      );
      if (!allowed) {
        return false;
      }
    }
    return true;
  }
}
