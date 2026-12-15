import { decideCloseDocument } from "../../domain/document/close-decision";
import type { DocumentId } from "../../domain/document/types";
import { closedTabStack } from "./closed-tab-stack";
import type { DocumentService } from "./document-service";

/** Push path onto reopen stack only after a successful close (not Cancel/Review). */
function pushClosedPath(service: DocumentService, documentId: DocumentId): void {
  const session = service
    .getCollection()
    .documents.find((doc) => doc.id === documentId);
  const path = session?.location?.canonicalPath;
  if (path) {
    closedTabStack.push(path);
  }
}

export type ClosePromptChoice = "save" | "discard" | "cancel" | "review";

export interface ClosePromptState {
  readonly documentId: DocumentId;
  readonly title: string;
  readonly message: string;
  readonly kind: "unsaved" | "conflict";
}

export interface RequestCloseTabOptions {
  /**
   * When true (default), successful close pushes the path onto the reopen stack.
   * File-ops trash/rename/move must pass false — the path is about to disappear.
   */
  readonly armReopen?: boolean;
}

export class CloseCoordinator {
  private prompt: ClosePromptState | null = null;
  private pendingQuit = false;
  /** Captured when a prompt is shown so resolvePrompt honors file-ops policy. */
  private pendingArmReopen = true;
  private readonly listeners = new Set<(prompt: ClosePromptState | null) => void>();

  subscribe(listener: (prompt: ClosePromptState | null) => void): () => void {
    this.listeners.add(listener);
    listener(this.prompt);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getPrompt(): ClosePromptState | null {
    return this.prompt;
  }

  isQuitPending(): boolean {
    return this.pendingQuit;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.prompt);
    }
  }

  async requestCloseTab(
    service: DocumentService,
    documentId: DocumentId,
    labels: { title: string; unsavedMessage: string; conflictMessage: string },
    options?: RequestCloseTabOptions,
  ): Promise<boolean> {
    const armReopen = options?.armReopen ?? true;
    const session = service
      .getCollection()
      .documents.find((doc) => doc.id === documentId);
    if (!session) {
      return true;
    }
    const decision = decideCloseDocument(session, "close_tab");
    if (decision.kind === "allow") {
      if (armReopen) {
        pushClosedPath(service, documentId);
      }
      service.closeDocument(documentId);
      return true;
    }
    const scheduler = service.getRecoveryScheduler();
    if (scheduler) {
      await scheduler.flushDocument(documentId);
    }
    this.pendingArmReopen = armReopen;
    this.prompt = {
      documentId,
      title: labels.title,
      message:
        decision.kind === "prompt_conflict"
          ? labels.conflictMessage
          : labels.unsavedMessage,
      kind: decision.kind === "prompt_conflict" ? "conflict" : "unsaved",
    };
    this.emit();
    return false;
  }

  async requestQuit(
    service: DocumentService,
    labels: { title: string; unsavedMessage: string; conflictMessage: string },
  ): Promise<boolean> {
    const scheduler = service.getRecoveryScheduler();
    if (scheduler) {
      await scheduler.flushAll({ reason: "lifecycle" });
    }
    const dirty = service
      .getCollection()
      .documents.find((doc) => doc.isDirty || doc.externalChange.kind === "conflict");
    if (!dirty) {
      return true;
    }
    this.pendingQuit = true;
    if (scheduler) {
      await scheduler.flushDocument(dirty.id);
    }
    this.prompt = {
      documentId: dirty.id,
      title: labels.title,
      message:
        dirty.externalChange.kind === "conflict"
          ? labels.conflictMessage
          : labels.unsavedMessage,
      kind: dirty.externalChange.kind === "conflict" ? "conflict" : "unsaved",
    };
    this.emit();
    return false;
  }

  async resolvePrompt(
    service: DocumentService,
    choice: ClosePromptChoice,
    labels: { title: string; unsavedMessage: string; conflictMessage: string },
  ): Promise<boolean> {
    if (!this.prompt) {
      return true;
    }
    const { documentId } = this.prompt;
    if (choice === "cancel") {
      this.prompt = null;
      this.pendingQuit = false;
      this.pendingArmReopen = true;
      this.emit();
      return false;
    }
    if (choice === "review") {
      this.prompt = null;
      this.pendingQuit = false;
      this.pendingArmReopen = true;
      this.emit();
      return false; // do NOT call closeDocument; do NOT continue quit scan
    }
    if (choice === "save") {
      const saved = await service.saveDocument(documentId);
      if (!saved) {
        return false;
      }
    }
    if (choice === "discard") {
      const scheduler = service.getRecoveryScheduler();
      if (scheduler) {
        await scheduler.clearDocument(documentId);
      }
    }
    if (this.pendingArmReopen) {
      pushClosedPath(service, documentId);
    }
    this.pendingArmReopen = true;
    service.closeDocument(documentId);
    this.prompt = null;
    this.emit();

    if (this.pendingQuit) {
      const remainingDirty = service
        .getCollection()
        .documents.some((doc) => doc.isDirty || doc.externalChange.kind === "conflict");
      if (remainingDirty) {
        return this.requestQuit(service, labels);
      }
      this.pendingQuit = false;
      return true;
    }

    return true;
  }
}

export const closeCoordinator = new CloseCoordinator();
