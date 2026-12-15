import type { DocumentSession } from "../../domain/document/types";
import type { DocumentId } from "../../domain/document/types";
import { sha256HexUtf8 } from "../../domain/recovery/content-hash";
import type { RecoveryProtectionErrorReason } from "../../domain/recovery/recovery-protection-status";
import type { RecoveryPort } from "../ports/recovery-port";
import type { NotificationCoordinator } from "../notifications/notification-coordinator";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import { logger } from "../../infrastructure/logging/logger";
import { RecoveryProtectionService } from "./recovery-protection";

/** Stable toast id — probe + scheduler must share so NotificationCoordinator dedupes. */
export const RECOVERY_UNAVAILABLE_NOTIFICATION_ID = "recovery-unavailable";

export interface RecoverySchedulerSettings {
  readonly enabled: boolean;
  readonly idleMs: number;
  readonly retentionDays: number;
}

export type GetRecoverySettings = () => RecoverySchedulerSettings;
export type GetDocumentSession = (documentId: DocumentId) => DocumentSession | null;
export type GetDirtyDocuments = () => readonly DocumentSession[];
export type TranslateFn = (key: string) => string;

export class RecoveryScheduler {
  private readonly timers = new Map<DocumentId, ReturnType<typeof setTimeout>>();
  /** Only one write or deletion per document may reach recovery storage at a time. */
  private readonly pending = new Map<DocumentId, Promise<void>>();
  private readonly lastSuccessfulHash = new Map<DocumentId, string>();
  /** Bumped on clear to cancel in-flight success marking (H2). */
  private readonly epochs = new Map<DocumentId, number>();
  private notifications: NotificationCoordinator | null;
  private translate: TranslateFn;
  readonly protection: RecoveryProtectionService;

  constructor(
    private readonly port: RecoveryPort,
    private readonly getSettings: GetRecoverySettings,
    private readonly getDocument: GetDocumentSession,
    private readonly getDirtyDocuments: GetDirtyDocuments,
    notifications: NotificationCoordinator | null = null,
    translate: TranslateFn = (key) => key,
    protection?: RecoveryProtectionService,
  ) {
    this.notifications = notifications;
    this.translate = translate;
    this.protection = protection ?? new RecoveryProtectionService();
  }

  configureNotifications(notifications: NotificationCoordinator | null): void {
    this.notifications = notifications;
  }

  setTranslate(translate: TranslateFn): void {
    this.translate = translate;
  }

  onDocumentsChanged(documents: readonly DocumentSession[]): void {
    const settings = this.getSettings();
    this.protection.setEnabled(settings.enabled);
    const dirty = documents.filter((doc) => doc.isDirty);
    this.protection.setDirtyDocs(
      dirty.map((doc) => ({
        documentId: doc.id,
        recoveryRevision: doc.recoveryRevision,
      })),
    );

    if (!settings.enabled) {
      this.cancelAllTimers();
      this.notifyUnavailableIfNeeded();
      return;
    }

    for (const doc of dirty) {
      this.scheduleDocument(doc);
    }
    this.notifyUnavailableIfNeeded();
  }

  scheduleDocument(session: DocumentSession): void {
    const settings = this.getSettings();
    if (!settings.enabled || !session.isDirty) {
      return;
    }
    this.cancelTimer(session.id);
    const timer = setTimeout(() => {
      this.timers.delete(session.id);
      void this.flushDocument(session.id);
    }, settings.idleMs);
    this.timers.set(session.id, timer);
  }

  async flushDocument(documentId: DocumentId): Promise<void> {
    this.cancelTimer(documentId);
    const epoch = this.currentEpoch(documentId);
    await this.enqueue(documentId, async () => {
      const current = this.getDocument(documentId);
      const settings = this.getSettings();
      if (
        !current?.isDirty ||
        !settings.enabled ||
        this.currentEpoch(documentId) !== epoch
      )
        return;
      // Deduplication is optional. Rust computes the authoritative checksum
      // when saving, so a missing browser digest must not block recovery or quit.
      const hash = await sha256HexUtf8(current.text).catch(() => null);
      const latest = this.getDocument(documentId);
      if (
        this.currentEpoch(documentId) !== epoch ||
        !latest?.isDirty ||
        latest.recoveryRevision !== current.recoveryRevision ||
        latest.text !== current.text ||
        !this.getSettings().enabled
      )
        return;
      if (this.lastSuccessfulHash.get(documentId) === hash) {
        this.protection.markWriteSuccess(documentId, latest.recoveryRevision, hash);
        return;
      }
      await this.runWrite(
        latest,
        settings.retentionDays,
        epoch,
        latest.recoveryRevision,
      );
    });
  }

  async flushAll(options?: { reason?: string }): Promise<void> {
    void options;
    if (this.getSettings().enabled) {
      await Promise.all(
        this.getDirtyDocuments().map((doc) => this.flushDocument(doc.id)),
      );
    }
    // Undo may already have made every document clean. In that case a delete
    // can still be waiting behind a write when the OS asks the app to quit.
    while (this.pending.size > 0) await Promise.all(this.pending.values());
  }

  async clearDocument(documentId: DocumentId): Promise<void> {
    this.bumpEpoch(documentId);
    this.cancelTimer(documentId);
    this.lastSuccessfulHash.delete(documentId);
    this.protection.clearDocument(documentId);
    await this.enqueue(documentId, async () => {
      try {
        await this.port.deleteSnapshot({ documentId });
      } catch (error) {
        // Do not retry a delete past a new edit or log the document's path.
        logRecoveryFailure(
          "delete",
          error instanceof TauriInvokeError ? error : undefined,
        );
      }
    });
  }

  private async enqueue(
    documentId: DocumentId,
    operation: () => Promise<void>,
  ): Promise<void> {
    const prior = this.pending.get(documentId) ?? Promise.resolve();
    // A failed operation must not prevent subsequent cleanup or retries.
    const task = prior.then(operation, operation);
    this.pending.set(documentId, task);
    try {
      await task;
    } finally {
      if (this.pending.get(documentId) === task) this.pending.delete(documentId);
    }
  }

  private bumpEpoch(documentId: DocumentId): number {
    const next = (this.epochs.get(documentId) ?? 0) + 1;
    this.epochs.set(documentId, next);
    return next;
  }

  private currentEpoch(documentId: DocumentId): number {
    return this.epochs.get(documentId) ?? 0;
  }

  private applyGcedInvalidation(
    deletedDocumentIds: readonly string[],
    excludeDocumentId?: DocumentId,
  ): void {
    for (const documentId of deletedDocumentIds) {
      if (excludeDocumentId && documentId === excludeDocumentId) {
        continue;
      }
      this.lastSuccessfulHash.delete(documentId);
      this.protection.invalidateDurableOk(documentId);
    }
    this.notifyUnavailableIfNeeded();
  }

  private async runWrite(
    session: DocumentSession,
    retentionDays: number,
    epochAtStart: number,
    revision: number,
  ): Promise<void> {
    const documentId = session.id;
    try {
      const result = await this.port.writeSnapshot({
        documentId,
        displayName: session.displayName,
        canonicalPath: session.location?.canonicalPath ?? null,
        revision,
        text: session.text,
        encoding: session.encoding,
        lineEnding: session.lineEnding,
        hadFinalNewline: session.hadFinalNewline,
        baseContentHash: session.diskFingerprint?.contentHash ?? null,
        retentionDays,
      });

      this.applyGcedInvalidation(result.deletedDocumentIds, documentId);

      if (this.currentEpoch(documentId) !== epochAtStart) {
        // Cleared while in flight — do not claim protection; disk entry is deleted by clear.
        return;
      }

      this.lastSuccessfulHash.set(documentId, result.contentHash);
      this.protection.markWriteSuccess(
        documentId,
        revision,
        result.contentHash,
        result.capturedAtMs,
      );
      this.notifyUnavailableIfNeeded();
    } catch (error) {
      if (this.currentEpoch(documentId) !== epochAtStart) {
        return;
      }
      logRecoveryFailure("write", error);
      const mapped = mapRecoveryError(error);
      this.protection.markWriteFailure(documentId, mapped.reason, mapped.retryable);
      this.notifyUnavailableIfNeeded();
    }
  }

  private cancelTimer(documentId: DocumentId): void {
    const timer = this.timers.get(documentId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(documentId);
    }
  }

  private cancelAllTimers(): void {
    for (const documentId of [...this.timers.keys()]) {
      this.cancelTimer(documentId);
    }
  }

  private notifyUnavailableIfNeeded(): void {
    if (!this.protection.consumeUnavailableTransition()) {
      return;
    }
    this.notifications?.show({
      id: RECOVERY_UNAVAILABLE_NOTIFICATION_ID,
      level: "warning",
      message: this.translate("files.recovery.unavailableNotification"),
    });
  }
}

export function logRecoveryFailure(context: string, error: unknown): void {
  if (error instanceof TauriInvokeError) {
    const reasonValue = error.dto.safeDetails?.reason;
    logger.warn(`recovery ${context} failed`, {
      code: error.dto.code,
      reason:
        typeof reasonValue === "string" ||
        typeof reasonValue === "number" ||
        typeof reasonValue === "boolean"
          ? reasonValue
          : undefined,
      retryable: error.dto.retryable,
    });
    return;
  }
  const message = error instanceof Error ? error.message : "unknown";
  logger.warn(`recovery ${context} failed`, { reason: message });
}

function mapRecoveryError(error: unknown): {
  reason: RecoveryProtectionErrorReason;
  retryable: boolean;
} {
  if (error instanceof TauriInvokeError) {
    const reasonValue = error.dto.safeDetails?.reason;
    if (reasonValue === "budget") {
      return { reason: "budget", retryable: error.dto.retryable };
    }
    if (reasonValue === "corruption") {
      return { reason: "corruption", retryable: error.dto.retryable };
    }
    if (reasonValue === "io") {
      return { reason: "io", retryable: error.dto.retryable };
    }
    return { reason: "write_failed", retryable: error.dto.retryable };
  }
  return { reason: "write_failed", retryable: true };
}
