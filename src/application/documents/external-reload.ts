import type { NotificationCoordinator } from "../notifications/notification-coordinator";
import type { DocumentIoPort } from "../ports/document-io-port";
import type { CleanExternalChange } from "../../domain/settings/app-settings-v1";
import type { FileWatchReconciledEvent } from "../../domain/watch/file-watch-reconcile";
import type {
  DiskFingerprint,
  DocumentId,
  DocumentSession,
} from "../../domain/document/types";
import {
  DEFAULT_DOCUMENT_LAYOUT,
  findDocumentById,
  findDocumentByPath,
  setDocumentLayout,
  updateDocument,
  type DocumentCollection,
  type DocumentLayoutState,
} from "../../domain/document/document-collection";
import { reduceDocumentSession } from "../../domain/document/lifecycle";

export const EXTERNAL_RELOAD_COALESCE_MS = 100;

function isPathLifecycleOwned(session: DocumentSession): boolean {
  return (
    session.externalChange.kind === "deleted" || session.externalChange.kind === "moved"
  );
}

export interface AcknowledgeDiskContentArgs {
  readonly path: string;
  readonly contentHash: string;
  readonly byteLength: number;
}

export type AcknowledgeDiskContentFn = (
  args: AcknowledgeDiskContentArgs,
) => Promise<void>;

export type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

export interface ExternalReloadHost {
  getCollection(): DocumentCollection;
  setCollection(collection: DocumentCollection): void;
  getCleanExternalChange(): CleanExternalChange;
  getNotifications(): NotificationCoordinator | null;
  acknowledgeDiskContent: AcknowledgeDiskContentFn;
  translate: TranslateFn;
  io: DocumentIoPort;
  captureLayout?: (documentId: DocumentId) => DocumentLayoutState | null;
}

/**
 * Coalesced clean auto-reload / prompt / dirty conflict stub (P6-03).
 */
export class ExternalReloadController {
  private readonly coalesceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingFingerprint = new Map<string, DiskFingerprint>();
  private readonly reloadGeneration = new Map<string, number>();
  private readonly lastHandledExternalHash = new Map<string, string>();
  private readonly inFlight = new Set<string>();

  constructor(private readonly host: ExternalReloadHost) {}

  dispose(): void {
    for (const timer of this.coalesceTimers.values()) {
      clearTimeout(timer);
    }
    this.coalesceTimers.clear();
    this.pendingFingerprint.clear();
    this.reloadGeneration.clear();
    this.inFlight.clear();
  }

  /**
   * Cancel coalesce timer + pending fingerprint and invalidate in-flight reloads
   * for `path` (P6-07: enter Missing / moved must not let stale reload promote conflict).
   */
  cancelPendingForPath(path: string): void {
    this.bumpGeneration(path);
    const timer = this.coalesceTimers.get(path);
    if (timer) {
      clearTimeout(timer);
    }
    this.coalesceTimers.delete(path);
    this.pendingFingerprint.delete(path);
    this.inFlight.delete(path);
  }

  handleDiskExternalChange(event: FileWatchReconciledEvent): void {
    if (event.outcome !== "externalChange") {
      return;
    }
    const path = event.path;
    const session = findDocumentByPath(this.host.getCollection(), path);
    if (!session || !session.location) {
      return;
    }

    // P6-07 D2.1: Missing / moved reappear owned exclusively by path-lifecycle.
    if (isPathLifecycleOwned(session)) {
      this.cancelPendingForPath(path);
      return;
    }

    if (event.readStatus !== "ok" || !event.fingerprint) {
      this.notify(
        `external-reload-error:${session.id}`,
        "error",
        "files.externalReloadFailed",
      );
      return;
    }

    const lastHash = this.lastHandledExternalHash.get(path);
    const currentDiskHash =
      session.externalChange.kind === "conflict"
        ? session.externalChange.diskFingerprint.contentHash
        : session.diskFingerprint?.contentHash;
    // A Save or conflict resolution can advance the baseline after this hash was
    // handled. Restoring those old bytes is then a new external change.
    if (
      lastHash &&
      lastHash === event.fingerprint.contentHash &&
      currentDiskHash === lastHash
    ) {
      return;
    }

    this.pendingFingerprint.set(path, event.fingerprint);
    const existing = this.coalesceTimers.get(path);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      this.coalesceTimers.delete(path);
      void this.runCoalesced(path);
    }, EXTERNAL_RELOAD_COALESCE_MS);
    this.coalesceTimers.set(path, timer);
  }

  async acceptExternalReload(documentId: DocumentId): Promise<void> {
    const session = findDocumentById(this.host.getCollection(), documentId);
    if (!session?.location) {
      return;
    }
    const path = session.location.canonicalPath;
    const fingerprint =
      session.externalChange.kind === "reloading"
        ? session.externalChange.detectedFingerprint
        : (this.pendingFingerprint.get(path) ?? session.diskFingerprint);
    if (!fingerprint) {
      return;
    }
    this.pendingFingerprint.set(path, fingerprint);
    await this.executeReload(path, documentId, fingerprint, { fromPrompt: true });
  }

  dismissExternalReload(documentId: DocumentId): void {
    const session = findDocumentById(this.host.getCollection(), documentId);
    if (!session?.location) {
      return;
    }
    const path = session.location.canonicalPath;
    this.bumpGeneration(path);
    const timer = this.coalesceTimers.get(path);
    if (timer) {
      clearTimeout(timer);
    }
    this.coalesceTimers.delete(path);
    this.pendingFingerprint.delete(path);
    // Keep lastHandled unset so further disk events can re-prompt.
    this.host.setCollection(
      updateDocument(this.host.getCollection(), documentId, (current) =>
        reduceDocumentSession(current, { kind: "dismiss_external_reload" }),
      ),
    );
    this.host.getNotifications()?.dismiss(`external-reload:${documentId}`);
  }

  private async runCoalesced(path: string): Promise<void> {
    const fingerprint = this.pendingFingerprint.get(path);
    if (!fingerprint) {
      return;
    }
    const session = findDocumentByPath(this.host.getCollection(), path);
    if (!session?.location) {
      return;
    }

    // Stale coalesce after enter Missing/moved (intake-only guard is insufficient).
    if (isPathLifecycleOwned(session)) {
      this.cancelPendingForPath(path);
      return;
    }

    if (session.isDirty || session.externalChange.kind === "conflict") {
      await this.handleDirtyConflict(path, session.id, fingerprint);
      return;
    }

    const mode = this.host.getCleanExternalChange();
    if (mode === "prompt") {
      this.enterPromptReloading(session.id, fingerprint);
      return;
    }

    await this.executeReload(path, session.id, fingerprint, { fromPrompt: false });
  }

  private enterPromptReloading(
    documentId: DocumentId,
    fingerprint: DiskFingerprint,
  ): void {
    this.host.setCollection(
      updateDocument(this.host.getCollection(), documentId, (session) => {
        if (session.isDirty) {
          return session;
        }
        return reduceDocumentSession(session, {
          kind: "apply_external_change",
          event: { kind: "external_modified", fingerprint },
        });
      }),
    );
  }

  private async executeReload(
    path: string,
    documentId: DocumentId,
    expectedFingerprint: DiskFingerprint,
    options: { readonly fromPrompt: boolean },
  ): Promise<void> {
    const precheck = findDocumentById(this.host.getCollection(), documentId);
    if (!precheck?.location || isPathLifecycleOwned(precheck)) {
      this.cancelPendingForPath(path);
      return;
    }

    const generation = this.bumpGeneration(path);
    this.inFlight.add(path);

    // Brief reloading state for auto path so failures can reload_aborted cleanly.
    if (!options.fromPrompt) {
      this.host.setCollection(
        updateDocument(this.host.getCollection(), documentId, (session) => {
          if (session.isDirty || isPathLifecycleOwned(session)) {
            return session;
          }
          if (session.externalChange.kind === "reloading") {
            return reduceDocumentSession(session, {
              kind: "apply_external_change",
              event: { kind: "external_modified", fingerprint: expectedFingerprint },
            });
          }
          return reduceDocumentSession(session, {
            kind: "apply_external_change",
            event: { kind: "external_modified", fingerprint: expectedFingerprint },
          });
        }),
      );
    } else {
      // Refresh detected fingerprint while banner is up.
      this.host.setCollection(
        updateDocument(this.host.getCollection(), documentId, (session) => {
          if (session.externalChange.kind !== "reloading") {
            return session;
          }
          return reduceDocumentSession(session, {
            kind: "apply_external_change",
            event: { kind: "external_modified", fingerprint: expectedFingerprint },
          });
        }),
      );
    }

    try {
      const result = await this.host.io.read(path);
      if (this.isStaleGeneration(path, generation)) {
        return;
      }

      const session = findDocumentById(this.host.getCollection(), documentId);
      if (!session?.location || session.location.canonicalPath !== path) {
        return;
      }

      if (isPathLifecycleOwned(session)) {
        this.cancelPendingForPath(path);
        return;
      }

      // Dirty raced during read → conflict stub (D8).
      if (session.isDirty) {
        await this.emitConflictDetected(documentId, result.text, result.fingerprint);
        this.lastHandledExternalHash.set(path, result.fingerprint.contentHash);
        this.pendingFingerprint.delete(path);
        return;
      }

      // Hash mismatch vs coalesced event → adopt freshest read into pending and
      // reschedule via coalesce (never recurse immediately).
      const pending = this.pendingFingerprint.get(path) ?? expectedFingerprint;
      if (result.fingerprint.contentHash !== pending.contentHash) {
        this.pendingFingerprint.set(path, result.fingerprint);
        const existing = this.coalesceTimers.get(path);
        if (existing) {
          clearTimeout(existing);
        }
        const timer = setTimeout(() => {
          this.coalesceTimers.delete(path);
          void this.runCoalesced(path);
        }, EXTERNAL_RELOAD_COALESCE_MS);
        this.coalesceTimers.set(path, timer);
        return;
      }

      const priorLayout =
        this.host.captureLayout?.(documentId) ??
        this.host.getCollection().layouts[documentId] ??
        DEFAULT_DOCUMENT_LAYOUT;
      const restoreToken = (priorLayout.restoreToken ?? 0) + 1;
      const nextLayout: DocumentLayoutState = {
        ...priorLayout,
        restoreToken,
      };

      let collection = updateDocument(
        this.host.getCollection(),
        documentId,
        (current) =>
          reduceDocumentSession(current, {
            kind: "accept_external_reload",
            text: result.text,
            encoding: result.encoding,
            lineEnding: result.lineEnding,
            hadFinalNewline: result.hadFinalNewline,
            fingerprint: result.fingerprint,
          }),
      );
      collection = setDocumentLayout(collection, documentId, nextLayout);
      this.host.setCollection(collection);

      this.lastHandledExternalHash.set(path, result.fingerprint.contentHash);
      this.pendingFingerprint.delete(path);

      await this.acknowledgeWithRetry(path, result.fingerprint);

      this.notify(`external-reload:${documentId}`, "info", "files.externalReloaded");
    } catch {
      if (this.isStaleGeneration(path, generation)) {
        return;
      }
      if (options.fromPrompt) {
        // Keep banner; soft warning.
        this.notify(
          `external-reload:${documentId}`,
          "warning",
          "files.externalReloadFailed",
        );
        this.host.setCollection(
          updateDocument(this.host.getCollection(), documentId, (session) =>
            reduceDocumentSession(session, {
              kind: "apply_external_change",
              event: { kind: "reload_failed" },
            }),
          ),
        );
      } else {
        this.host.setCollection(
          updateDocument(this.host.getCollection(), documentId, (session) =>
            reduceDocumentSession(session, {
              kind: "apply_external_change",
              event: { kind: "reload_aborted" },
            }),
          ),
        );
        this.notify(
          `external-reload:${documentId}`,
          "warning",
          "files.externalReloadFailed",
        );
      }
    } finally {
      this.inFlight.delete(path);
    }
  }

  private async handleDirtyConflict(
    path: string,
    documentId: DocumentId,
    fingerprint: DiskFingerprint,
  ): Promise<void> {
    const precheck = findDocumentById(this.host.getCollection(), documentId);
    if (!precheck?.location || isPathLifecycleOwned(precheck)) {
      this.cancelPendingForPath(path);
      return;
    }

    const generation = this.bumpGeneration(path);
    try {
      const result = await this.host.io.read(path);
      if (this.isStaleGeneration(path, generation)) {
        return;
      }
      const session = findDocumentById(this.host.getCollection(), documentId);
      if (!session?.location || session.location.canonicalPath !== path) {
        return;
      }
      if (isPathLifecycleOwned(session)) {
        this.cancelPendingForPath(path);
        return;
      }
      // Prefer read fingerprint; fall back to event fingerprint if somehow missing.
      const diskFp = result.fingerprint ?? fingerprint;
      await this.emitConflictDetected(documentId, result.text, diskFp);
      this.lastHandledExternalHash.set(path, diskFp.contentHash);
      this.pendingFingerprint.delete(path);
    } catch {
      if (this.isStaleGeneration(path, generation)) {
        return;
      }
      this.notify(
        `external-reload-error:${documentId}`,
        "error",
        "files.externalReloadFailed",
      );
    }
  }

  private async emitConflictDetected(
    documentId: DocumentId,
    diskText: string,
    diskFingerprint: DiskFingerprint,
  ): Promise<void> {
    const session = findDocumentById(this.host.getCollection(), documentId);
    if (!session) {
      return;
    }
    const enteringConflict = session.externalChange.kind !== "conflict";
    this.host.setCollection(
      updateDocument(this.host.getCollection(), documentId, (current) =>
        reduceDocumentSession(current, {
          kind: "apply_external_change",
          event: {
            kind: "conflict_detected",
            baseText: current.baseText,
            localText: current.text,
            diskText,
            diskFingerprint,
          },
        }),
      ),
    );
    if (enteringConflict) {
      this.notify(
        `external-conflict:${documentId}`,
        "warning",
        "files.externalConflict",
      );
    }
  }

  private async acknowledgeWithRetry(
    path: string,
    fingerprint: DiskFingerprint,
  ): Promise<void> {
    const args: AcknowledgeDiskContentArgs = {
      path,
      contentHash: fingerprint.contentHash,
      byteLength: fingerprint.byteLength,
    };
    try {
      await this.host.acknowledgeDiskContent(args);
      return;
    } catch {
      // retry once
    }
    try {
      await this.host.acknowledgeDiskContent(args);
    } catch {
      this.notify(`external-ack:${path}`, "warning", "files.externalAckFailed");
    }
  }

  private bumpGeneration(path: string): number {
    const next = (this.reloadGeneration.get(path) ?? 0) + 1;
    this.reloadGeneration.set(path, next);
    return next;
  }

  private isStaleGeneration(path: string, generation: number): boolean {
    return this.reloadGeneration.get(path) !== generation;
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

/** Clamp selection offsets and top line against a document string. */
export function clampLayoutToText(
  layout: DocumentLayoutState,
  text: string,
): DocumentLayoutState {
  const length = text.length;
  const lineCount = Math.max(1, text.split(/\r\n|\r|\n/).length);
  const topVisibleLine = Math.min(Math.max(1, layout.topVisibleLine), lineCount);
  const selectionAnchor = Math.min(Math.max(0, layout.selectionAnchor), length);
  const selectionHead = Math.min(Math.max(0, layout.selectionHead), length);
  return {
    ...layout,
    topVisibleLine,
    topVisibleColumn: layout.topVisibleColumn ?? 1,
    selectionAnchor,
    selectionHead,
  };
}
