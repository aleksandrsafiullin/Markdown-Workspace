import type { NotificationCoordinator } from "../notifications/notification-coordinator";
import type { DocumentIoPort } from "../ports/document-io-port";
import type { FileWatchReconciledEvent } from "../../domain/watch/file-watch-reconcile";
import type { DocumentId, DocumentSession } from "../../domain/document/types";
import {
  findDocumentById,
  findDocumentByPath,
  updateDocument,
  type DocumentCollection,
} from "../../domain/document/document-collection";
import {
  isDocumentMissing,
  reduceDocumentSession,
} from "../../domain/document/lifecycle";
import { evaluateExternalMoveIdentity } from "../../domain/document/external-move-identity";
import { EXTERNAL_RELOAD_COALESCE_MS, type TranslateFn } from "./external-reload";

export type CanonicalizeAuthorizedPathFn = (
  path: string,
) => Promise<{ readonly canonicalPath: string; readonly displayPath: string }>;

export interface ExternalPathLifecycleHost {
  getCollection(): DocumentCollection;
  setCollection(collection: DocumentCollection): void;
  getNotifications(): NotificationCoordinator | null;
  translate: TranslateFn;
  io: DocumentIoPort;
  canonicalizeAuthorizedPath: CanonicalizeAuthorizedPathFn;
  /** Cancel ExternalReload coalesce/in-flight when entering Missing/moved. */
  cancelExternalReloadForPath: (path: string) => void;
}

function fileNameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || path;
}

function matchDeletedDocument(
  collection: DocumentCollection,
  event: FileWatchReconciledEvent,
): DocumentSession | null {
  const byPath = findDocumentByPath(collection, event.path);
  if (byPath?.location) {
    return byPath;
  }
  if (event.previousPath) {
    return findDocumentByPath(collection, event.previousPath) ?? null;
  }
  return null;
}

function matchMovedDocument(
  collection: DocumentCollection,
  event: FileWatchReconciledEvent,
): DocumentSession | null {
  if (!event.previousPath) {
    return null;
  }
  return findDocumentByPath(collection, event.previousPath) ?? null;
}

/**
 * Owns external delete / move / Missing-reappear (P6-07).
 */
export class ExternalPathLifecycleController {
  private readonly coalesceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingEvents = new Map<string, FileWatchReconciledEvent>();
  private readonly generation = new Map<string, number>();
  private readonly toastedDeleted = new Set<string>();

  constructor(private readonly host: ExternalPathLifecycleHost) {}

  dispose(): void {
    for (const timer of this.coalesceTimers.values()) {
      clearTimeout(timer);
    }
    this.coalesceTimers.clear();
    this.pendingEvents.clear();
    this.generation.clear();
    this.toastedDeleted.clear();
  }

  clearMapsForDocument(documentId: DocumentId, paths: readonly string[]): void {
    for (const path of paths) {
      this.bumpGeneration(path);
      const timer = this.coalesceTimers.get(path);
      if (timer) {
        clearTimeout(timer);
      }
      this.coalesceTimers.delete(path);
      this.pendingEvents.delete(path);
      this.toastedDeleted.delete(documentId);
    }
  }

  handlePathLifecycleEvent(event: FileWatchReconciledEvent): void {
    if (
      event.outcome !== "externallyDeleted" &&
      event.outcome !== "externallyMoved" &&
      event.outcome !== "externalChange"
    ) {
      return;
    }

    const matchKey =
      event.outcome === "externallyMoved"
        ? (event.previousPath ?? event.path)
        : (event.previousPath ?? event.path);

    this.pendingEvents.set(matchKey, event);
    const existing = this.coalesceTimers.get(matchKey);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      this.coalesceTimers.delete(matchKey);
      const pending = this.pendingEvents.get(matchKey);
      this.pendingEvents.delete(matchKey);
      if (pending) {
        void this.runCoalesced(pending);
      }
    }, EXTERNAL_RELOAD_COALESCE_MS);
    this.coalesceTimers.set(matchKey, timer);
  }

  private async runCoalesced(event: FileWatchReconciledEvent): Promise<void> {
    switch (event.outcome) {
      case "externallyDeleted":
        this.handleDeleted(event);
        return;
      case "externallyMoved":
        await this.handleMoved(event);
        return;
      case "externalChange":
        await this.handleMissingReappear(event);
        return;
      default:
        return;
    }
  }

  private handleDeleted(event: FileWatchReconciledEvent): void {
    const session = matchDeletedDocument(this.host.getCollection(), event);
    if (!session?.location) {
      return;
    }
    const lastKnownPath = session.location.canonicalPath;
    // Invalidate any ExternalReload coalesce/in-flight before Missing stickiness.
    this.host.cancelExternalReloadForPath(lastKnownPath);
    this.host.setCollection(
      updateDocument(this.host.getCollection(), session.id, (current) =>
        reduceDocumentSession(current, {
          kind: "mark_externally_deleted",
          lastKnownPath,
        }),
      ),
    );
    if (!this.toastedDeleted.has(session.id)) {
      this.toastedDeleted.add(session.id);
      this.notify(`external-deleted:${session.id}`, "warning", "files.externalDeleted");
    }
  }

  private async handleMoved(event: FileWatchReconciledEvent): Promise<void> {
    const previousPath = event.previousPath;
    const candidatePath = event.candidatePath;
    if (!previousPath || !candidatePath) {
      return;
    }

    const session = matchMovedDocument(this.host.getCollection(), event);
    if (!session?.location) {
      return;
    }

    let authorizedCandidate: string | null;
    try {
      const authorized = await this.host.canonicalizeAuthorizedPath(candidatePath);
      authorizedCandidate = authorized.canonicalPath;
    } catch {
      authorizedCandidate = null;
    }

    let destIsDirectory = false;
    if (authorizedCandidate) {
      try {
        await this.host.io.metadata(authorizedCandidate);
      } catch {
        // InvalidPath / non-file → treat as directory-like unsafe.
        destIsDirectory = true;
      }
    }

    const identity = evaluateExternalMoveIdentity({
      previousPath,
      candidatePath,
      authorizedCandidatePath: authorizedCandidate,
      destIsDirectory,
      destFingerprint: event.fingerprint,
      sessionFingerprint: session.diskFingerprint,
      collection: this.host.getCollection(),
    });

    if (!identity.safe) {
      // D4.2 — treat previous as deletion only.
      this.handleDeleted({
        ...event,
        outcome: "externallyDeleted",
        path: previousPath,
        previousPath,
        candidatePath: null,
        fingerprint: null,
      });
      return;
    }

    const displayPath = fileNameFromPath(identity.canonicalCandidate);
    const gen = this.bumpGeneration(previousPath);
    this.host.cancelExternalReloadForPath(previousPath);
    this.host.setCollection(
      updateDocument(this.host.getCollection(), session.id, (current) => {
        if (current.location?.canonicalPath !== previousPath) {
          return current;
        }
        return reduceDocumentSession(current, {
          kind: "accept_external_move",
          canonicalPath: identity.canonicalCandidate,
          displayPath,
          fingerprint: event.fingerprint,
        });
      }),
    );
    if (this.isStaleGeneration(previousPath, gen)) {
      return;
    }
    this.clearMapsForDocument(session.id, [previousPath, identity.canonicalCandidate]);
    this.notify(`external-moved:${session.id}`, "info", "files.externalMoved");
  }

  private async handleMissingReappear(event: FileWatchReconciledEvent): Promise<void> {
    const session = matchDeletedDocument(this.host.getCollection(), event);
    if (!session?.location || !isDocumentMissing(session)) {
      // Non-Missing externalChange is owned by ExternalReloadController.
      return;
    }

    const path = session.location.canonicalPath;
    const generation = this.bumpGeneration(path);
    try {
      const result = await this.host.io.read(path);
      if (this.isStaleGeneration(path, generation)) {
        return;
      }
      const current = findDocumentById(this.host.getCollection(), session.id);
      if (!current?.location || !isDocumentMissing(current)) {
        return;
      }

      if (result.text === current.text) {
        this.host.setCollection(
          updateDocument(this.host.getCollection(), session.id, (doc) =>
            reduceDocumentSession(doc, {
              kind: "mark_saved",
              text: result.text,
              fingerprint: result.fingerprint,
              savedAtMs: Date.now(),
            }),
          ),
        );
        this.clearMapsForDocument(session.id, [path]);
        this.notify(
          `external-reappear:${session.id}`,
          "info",
          "files.externalReloaded",
        );
        return;
      }

      this.host.setCollection(
        updateDocument(this.host.getCollection(), session.id, (doc) =>
          reduceDocumentSession(doc, {
            kind: "apply_external_change",
            event: {
              kind: "conflict_detected",
              baseText: doc.baseText,
              localText: doc.text,
              diskText: result.text,
              diskFingerprint: result.fingerprint,
            },
          }),
        ),
      );
      this.notify(
        `external-conflict:${session.id}`,
        "warning",
        "files.externalConflict",
      );
    } catch {
      if (this.isStaleGeneration(path, generation)) {
        return;
      }
      this.notify(
        `external-reappear-error:${session.id}`,
        "error",
        "files.externalReloadFailed",
      );
    }
  }

  private bumpGeneration(path: string): number {
    const next = (this.generation.get(path) ?? 0) + 1;
    this.generation.set(path, next);
    return next;
  }

  private isStaleGeneration(path: string, generation: number): boolean {
    return this.generation.get(path) !== generation;
  }

  private notify(id: string, level: "info" | "warning" | "error", key: string): void {
    const notifications = this.host.getNotifications();
    if (!notifications) {
      return;
    }
    notifications.show({
      id,
      level,
      message: this.host.translate(key),
    });
  }
}
