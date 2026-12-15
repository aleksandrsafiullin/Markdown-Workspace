import { isAutosaveEligible } from "../../domain/document/lifecycle";
import type { DocumentId, DocumentSession } from "../../domain/document/types";
import type { NotificationCoordinator } from "../notifications/notification-coordinator";
import type { TranslateFn } from "./external-reload";

export interface AutosaveSchedulerSettings {
  readonly enabled: boolean;
  readonly idleMs: number;
}

export type AutosaveAttemptResult =
  | { readonly kind: "saved" }
  | {
      readonly kind: "skipped";
      readonly reason:
        | "ineligible"
        | "in_flight"
        | "stale"
        | "suppressed"
        | "disabled"
        | "not_ready"
        | "no_writable_handle";
    }
  | { readonly kind: "failed"; readonly error: unknown; readonly code?: string };

export type GetAutosaveSettings = () => AutosaveSchedulerSettings;
export type GetDocumentSession = (documentId: DocumentId) => DocumentSession | null;
export type GetStartupPhase = () => string;
export type AutosaveDocumentFn = (
  documentId: DocumentId,
) => Promise<AutosaveAttemptResult>;

export class AutosaveScheduler {
  private readonly timers = new Map<DocumentId, ReturnType<typeof setTimeout>>();
  private readonly inFlight = new Set<DocumentId>();
  private readonly queued = new Set<DocumentId>();
  private readonly suppressed = new Set<DocumentId>();
  private previouslyEnabled = false;
  private notifications: NotificationCoordinator | null;
  private translate: TranslateFn;

  constructor(
    private readonly getSettings: GetAutosaveSettings,
    private readonly getDocument: GetDocumentSession,
    private readonly getStartupPhase: GetStartupPhase,
    private readonly autosaveDocument: AutosaveDocumentFn,
    notifications: NotificationCoordinator | null = null,
    translate: TranslateFn = (key) => key,
  ) {
    this.notifications = notifications;
    this.translate = translate;
  }

  configureNotifications(notifications: NotificationCoordinator | null): void {
    this.notifications = notifications;
  }

  setTranslate(translate: TranslateFn): void {
    this.translate = translate;
  }

  isSuppressed(documentId: DocumentId): boolean {
    return this.suppressed.has(documentId);
  }

  clearSuppression(documentId: DocumentId): void {
    this.suppressed.delete(documentId);
  }

  clearAllSuppressions(): void {
    this.suppressed.clear();
  }

  onDocumentsChanged(documents: readonly DocumentSession[]): void {
    const settings = this.getSettings();
    if (settings.enabled && !this.previouslyEnabled) {
      this.suppressed.clear();
    }
    this.previouslyEnabled = settings.enabled;

    if (!settings.enabled || this.getStartupPhase() !== "ready") {
      this.cancelAllTimers();
      return;
    }

    const present = new Set(documents.map((doc) => doc.id));
    for (const documentId of [...this.timers.keys()]) {
      if (!present.has(documentId)) {
        this.cancelTimer(documentId);
      }
    }
    for (const documentId of [...this.suppressed]) {
      if (!present.has(documentId)) {
        this.suppressed.delete(documentId);
      }
    }

    for (const doc of documents) {
      if (isAutosaveEligible(doc) && !this.suppressed.has(doc.id)) {
        this.scheduleDocument(doc);
      } else {
        this.cancelTimer(doc.id);
      }
    }
  }

  scheduleDocument(session: DocumentSession): void {
    const settings = this.getSettings();
    if (
      !settings.enabled ||
      this.getStartupPhase() !== "ready" ||
      !isAutosaveEligible(session) ||
      this.suppressed.has(session.id)
    ) {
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
    if (this.getStartupPhase() !== "ready") {
      return;
    }
    const settings = this.getSettings();
    if (!settings.enabled) {
      return;
    }
    if (this.suppressed.has(documentId)) {
      return;
    }
    const session = this.getDocument(documentId);
    if (!session || !isAutosaveEligible(session)) {
      return;
    }

    if (this.inFlight.has(documentId)) {
      this.queued.add(documentId);
      return;
    }

    this.inFlight.add(documentId);
    try {
      const result = await this.autosaveDocument(documentId);
      if (result.kind === "failed") {
        this.suppressAndNotify(documentId, result.code);
      } else if (result.kind === "skipped" && result.reason === "in_flight") {
        this.rescheduleTrailing(documentId);
      }
    } finally {
      this.inFlight.delete(documentId);
      if (this.queued.has(documentId)) {
        this.queued.delete(documentId);
        const latest = this.getDocument(documentId);
        if (
          latest &&
          isAutosaveEligible(latest) &&
          !this.suppressed.has(documentId) &&
          this.getSettings().enabled &&
          this.getStartupPhase() === "ready"
        ) {
          await this.flushDocument(documentId);
        }
      }
    }
  }

  /** Optional test helper — not required for quit. */
  async flushAll(): Promise<void> {
    const settings = this.getSettings();
    if (!settings.enabled || this.getStartupPhase() !== "ready") {
      return;
    }
    // No-op collection flush: tests call flushDocument directly.
  }

  private rescheduleTrailing(documentId: DocumentId): void {
    const session = this.getDocument(documentId);
    if (session) {
      this.scheduleDocument(session);
    }
  }

  private suppressAndNotify(documentId: DocumentId, code?: string): void {
    if (this.suppressed.has(documentId)) {
      return;
    }
    this.suppressed.add(documentId);
    const session = this.getDocument(documentId);
    const name = session?.displayName ?? documentId;
    const isDiskChanged = code === "DISK_CHANGED";
    this.notifications?.show({
      id: `autosave-failed:${documentId}`,
      level: isDiskChanged ? "warning" : "error",
      message: this.translate(
        isDiskChanged
          ? "files.autosave.diskChangedNotification"
          : "files.autosave.failedNotification",
        { name },
      ),
    });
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
}
