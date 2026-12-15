import type { DialogPort } from "../../application/ports/dialog-port";
import type { DocumentIoPort } from "../../application/ports/document-io-port";
import type { SessionPort } from "../../application/ports/session-port";
import type {
  BrowserFilePickerPort,
  PickedMarkdownFile,
} from "../ports/browser-file-picker-port";
import type { RecoveryPort } from "../ports/recovery-port";
import type { FileWatchReconcilePort } from "../ports/file-watch-reconcile-port";
import type { FileWatchService } from "../watch/file-watch-service";
import type { NotificationCoordinator } from "../notifications/notification-coordinator";
import type { CleanExternalChange } from "../../domain/settings/app-settings-v1";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import {
  EMPTY_DOCUMENT_COLLECTION,
  findDocumentById,
  findDocumentByPath,
  focusDocument,
  getActiveDocument,
  removeDocument,
  setDocumentLayout,
  updateDocument,
  upsertDocument,
  type DocumentCollection,
  type DocumentLayoutState,
} from "../../domain/document/document-collection";
import { touchRecentItem } from "../../domain/document/recent-items";
import {
  createUntitledDocument,
  isAutosaveEligible,
  isDocumentInConflict,
  isDocumentMissing,
  isDocumentSaveBlocked,
  reduceDocumentSession,
} from "../../domain/document/lifecycle";
import {
  detectLineEndings,
  normalizeToLf,
  serializeTextForWrite,
} from "../../domain/document/line-endings";
import {
  isOpenableTextDocumentName,
  isSvgFileName,
  suggestDocumentFileName,
} from "../../domain/document/svg-filename";
import {
  MARKDOWN_SAVE_FILTERS,
  SVG_SAVE_FILTERS,
} from "../../domain/document/document-dialog-filters";
import { HARD_MAX_BYTES } from "../../domain/document/size-limits";
import type {
  DocumentId,
  DocumentSession,
  LineEnding,
  SupportedEncoding,
} from "../../domain/document/types";
import {
  deriveViewMode,
  resolveSessionPaneVisibility,
  type PaneVisibility,
} from "../../domain/document/pane-visibility";
import {
  EMPTY_RECENT_ITEMS_V1,
  type SessionStateV1,
} from "../../domain/session/session-state-v1";
import {
  canonicalizeAuthorizedPath,
  selectNativeFile,
  selectSaveLease,
} from "../../infrastructure/tauri/document-io-adapter";
import { downloadTextFile } from "../../infrastructure/browser/browser-download";
import { isBrowserNoWritableHandleError } from "../../infrastructure/browser/browser-document-io-adapter";
import { pickSaveFileHandle } from "../../infrastructure/browser/browser-save-file-picker";
import { webFsHandleStore } from "../../infrastructure/browser/web-fs-handle-store";
import { isWebFsPath, webFsRootPath } from "../../infrastructure/browser/web-fs-path";
import { acknowledgeDiskContent as defaultAcknowledgeDiskContent } from "../../infrastructure/tauri/reconcile-ack-adapter";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import { notifyInvokeError } from "../notifications/notify-invoke-error";
import { applyFileOperationToDocuments } from "../../domain/document/path-relocation";
import type { FileOperationResult } from "../../domain/workspace/file-operations";
import {
  OpenDocumentWatchCoordinator,
  type DiskReconciledListener,
} from "./open-document-watch";
import {
  ExternalReloadController,
  type AcknowledgeDiskContentFn,
  type TranslateFn,
} from "./external-reload";
import {
  ExternalPathLifecycleController,
  type CanonicalizeAuthorizedPathFn,
} from "./external-path-lifecycle";
import {
  logRecoveryFailure,
  RecoveryScheduler,
  RECOVERY_UNAVAILABLE_NOTIFICATION_ID,
  type GetRecoverySettings,
} from "../recovery/recovery-scheduler";
import {
  AutosaveScheduler,
  type AutosaveAttemptResult,
  type GetAutosaveSettings,
} from "./autosave-scheduler";
import { sha256HexUtf8 } from "../../domain/recovery/content-hash";
import {
  shouldOfferRecoveryStartup,
  sortRecoverySummaries,
  truncateRecoveryInspectText,
} from "../../domain/recovery/recovery-startup";
import type {
  RecoverySnapshot,
  RecoverySnapshotSummary,
} from "../../domain/recovery/recovery-types";
import type { DocumentLocation } from "../../domain/document/types";
import { clear as clearRemoteImageAllowlist } from "../preview/remote-image-allowlist";

export type { AutosaveAttemptResult } from "./autosave-scheduler";

/**
 * Raised when a browser-picked file exceeds {@link HARD_MAX_BYTES}.
 * Surfaced via `notifyInvokeError` / command error path (`messageKey`).
 */
export class WebOpenTooLargeError extends Error {
  readonly messageKey = "errors.webOpenTooLarge";

  constructor() {
    super("errors.webOpenTooLarge");
    this.name = "WebOpenTooLargeError";
  }
}

export type DocumentStartupPhase = "probing" | "recovery" | "restoring" | "ready";

export type DocumentServiceListener = (collection: DocumentCollection) => void;
export type DocumentStartupListener = () => void;

export interface RecoveryInspectResult {
  readonly ok: true;
  readonly snapshot: RecoverySnapshot;
  readonly truncated: boolean;
  readonly text: string;
}

export interface RecoveryInspectError {
  readonly ok: false;
  readonly snapshotId: string;
  readonly messageKey: string;
}

export interface DocumentServiceOptions {
  readonly io: DocumentIoPort;
  readonly dialogs: DialogPort;
  readonly session: SessionPort;
  /** Injected only from composition when `!isTauri()`; tests inject a fake. */
  readonly browserFilePicker?: BrowserFilePickerPort;
  readonly testOnlyResolvePath?: (path: string) => Promise<string>;
  readonly testOnlySelectRoot?: (path: string) => Promise<string>;
  readonly testOnlySelectNativeFile?: () => Promise<{
    readonly grantId: string;
    readonly displayName: string;
  } | null>;
  readonly testOnlySelectSaveLease?: (
    operation: "document.saveAs",
    defaultName?: string,
    forbiddenPath?: string,
  ) => Promise<{ readonly leaseId: string; readonly displayPath?: string } | null>;
  readonly fileWatch?: FileWatchService;
  readonly fileWatchReconcile?: FileWatchReconcilePort;
  readonly getCleanExternalChange?: () => CleanExternalChange;
  readonly notifications?: NotificationCoordinator;
  readonly acknowledgeDiskContent?: AcknowledgeDiskContentFn;
  readonly translate?: TranslateFn;
  readonly canonicalizeAuthorizedPath?: CanonicalizeAuthorizedPathFn;
  readonly recovery?: RecoveryPort;
  readonly getRecoverySettings?: GetRecoverySettings;
  readonly getAutosaveSettings?: GetAutosaveSettings;
}

let untitledCounter = 0;

function createDocumentId(): DocumentId {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  untitledCounter += 1;
  return `doc-${Date.now()}-${untitledCounter}`;
}

function fileNameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || path;
}

const defaultTranslate: TranslateFn = (key) => key;

function isDiskChangedError(error: unknown): boolean {
  return error instanceof TauriInvokeError && error.dto.code === "DISK_CHANGED";
}

export class DocumentService {
  private collection: DocumentCollection = EMPTY_DOCUMENT_COLLECTION;
  private recent = EMPTY_RECENT_ITEMS_V1;
  private readonly generations = new Map<DocumentId, number>();
  private readonly operationGenerations = new Map<string, number>();
  private sessionGeneration = 0;
  private readonly listeners = new Set<DocumentServiceListener>();
  private readonly startupListeners = new Set<DocumentStartupListener>();
  private saveInFlight = 0;
  /** Manual save can overlap an autosave of the same snapshot. */
  private readonly pendingOriginalSaves = new Map<
    DocumentId,
    { readonly text: string; writes: number }
  >();
  private readonly testOnlyPathResolver?: (path: string) => Promise<string>;
  private readonly testOnlyNativeFileSelector?: DocumentServiceOptions["testOnlySelectNativeFile"];
  private readonly testOnlySaveLeaseSelector?: DocumentServiceOptions["testOnlySelectSaveLease"];
  private readonly openDocumentWatch: OpenDocumentWatchCoordinator | null;
  private getCleanExternalChange: () => CleanExternalChange;
  private notifications: NotificationCoordinator | null;
  private acknowledgeDiskContent: AcknowledgeDiskContentFn;
  private translate: TranslateFn;
  private readonly externalReload: ExternalReloadController;
  private readonly pathLifecycle: ExternalPathLifecycleController;
  private externalReloadStarted = false;
  private layoutCapture:
    ((documentId: DocumentId) => DocumentLayoutState | null) | null = null;
  private readonly recoveryScheduler: RecoveryScheduler | null;
  private readonly autosaveScheduler: AutosaveScheduler;
  private startupPhase: DocumentStartupPhase = "ready";
  private pendingRecoverySnapshots: RecoverySnapshotSummary[] = [];
  private readonly recoveryRowErrors = new Map<string, string>();
  private readonly openPathQueue: Array<{ path: string; grantId?: string }> = [];
  /** Browser picks / drops deferred until startup is ready (parity with openPathQueue). */
  private readonly openBrowserFileQueue: PickedMarkdownFile[] = [];
  private getRecoverySettings: GetRecoverySettings;
  private getAutosaveSettings: GetAutosaveSettings;

  constructor(private readonly options: DocumentServiceOptions) {
    this.testOnlyPathResolver = options.testOnlyResolvePath;
    this.testOnlyNativeFileSelector = options.testOnlySelectNativeFile;
    this.testOnlySaveLeaseSelector = options.testOnlySelectSaveLease;
    this.openDocumentWatch =
      options.fileWatch && options.fileWatchReconcile
        ? new OpenDocumentWatchCoordinator(
            options.fileWatch,
            options.fileWatchReconcile,
          )
        : null;
    this.getCleanExternalChange =
      options.getCleanExternalChange ??
      (() => DEFAULT_APP_SETTINGS_V1.files.cleanExternalChange);
    this.notifications = options.notifications ?? null;
    this.acknowledgeDiskContent =
      options.acknowledgeDiskContent ?? defaultAcknowledgeDiskContent;
    this.translate = options.translate ?? defaultTranslate;
    this.externalReload = new ExternalReloadController({
      getCollection: () => this.collection,
      setCollection: (collection) => this.setCollection(collection),
      getCleanExternalChange: () => this.getCleanExternalChange(),
      getNotifications: () => this.notifications,
      acknowledgeDiskContent: (args) => this.acknowledgeDiskContent(args),
      translate: (key, opts) => this.translate(key, opts),
      io: options.io,
      captureLayout: (documentId) => this.layoutCapture?.(documentId) ?? null,
    });
    this.pathLifecycle = new ExternalPathLifecycleController({
      getCollection: () => this.collection,
      setCollection: (collection) => this.setCollection(collection),
      getNotifications: () => this.notifications,
      translate: (key, opts) => this.translate(key, opts),
      io: options.io,
      canonicalizeAuthorizedPath:
        options.canonicalizeAuthorizedPath ??
        (async (path: string) => canonicalizeAuthorizedPath(path)),
      cancelExternalReloadForPath: (path) =>
        this.externalReload.cancelPendingForPath(path),
    });
    this.getRecoverySettings =
      options.getRecoverySettings ??
      (() => ({
        enabled: DEFAULT_APP_SETTINGS_V1.files.recoveryEnabled,
        idleMs: DEFAULT_APP_SETTINGS_V1.files.recoveryIdleMs,
        retentionDays: DEFAULT_APP_SETTINGS_V1.files.recoveryRetentionDays,
      }));
    this.getAutosaveSettings =
      options.getAutosaveSettings ??
      (() => ({
        enabled: DEFAULT_APP_SETTINGS_V1.files.autosaveOriginal,
        idleMs: DEFAULT_APP_SETTINGS_V1.files.autosaveIdleMs,
      }));
    this.recoveryScheduler = options.recovery
      ? new RecoveryScheduler(
          options.recovery,
          () => this.getRecoverySettings(),
          (documentId) => findDocumentById(this.collection, documentId) ?? null,
          () => this.collection.documents.filter((doc) => doc.isDirty),
          this.notifications,
          (key) => this.translate(key),
        )
      : null;
    this.autosaveScheduler = new AutosaveScheduler(
      () => this.getAutosaveSettings(),
      (documentId) => findDocumentById(this.collection, documentId) ?? null,
      () => this.startupPhase,
      (documentId) => this.autosaveDocument(documentId),
      this.notifications,
      (key, opts) => this.translate(key, opts),
    );
  }

  setLayoutCaptureProvider(
    provider: ((documentId: DocumentId) => DocumentLayoutState | null) | null,
  ): void {
    this.layoutCapture = provider;
  }

  configureExternalReload(config: {
    readonly getCleanExternalChange?: () => CleanExternalChange;
    readonly notifications?: NotificationCoordinator | null;
    readonly acknowledgeDiskContent?: AcknowledgeDiskContentFn;
    readonly translate?: TranslateFn;
  }): void {
    if (config.getCleanExternalChange) {
      this.getCleanExternalChange = config.getCleanExternalChange;
    }
    if (config.notifications !== undefined) {
      this.notifications = config.notifications;
      this.recoveryScheduler?.configureNotifications(config.notifications);
      this.autosaveScheduler.configureNotifications(config.notifications);
    }
    if (config.acknowledgeDiskContent) {
      this.acknowledgeDiskContent = config.acknowledgeDiskContent;
    }
    if (config.translate) {
      this.translate = config.translate;
      this.recoveryScheduler?.setTranslate((key) => this.translate(key));
      this.autosaveScheduler.setTranslate((key, opts) => this.translate(key, opts));
    }
  }

  getRecoveryScheduler(): RecoveryScheduler | null {
    return this.recoveryScheduler;
  }

  getAutosaveScheduler(): AutosaveScheduler {
    return this.autosaveScheduler;
  }

  /**
   * Subscribe DocumentService to disk external / path-lifecycle events (idempotent).
   */
  startExternalChangeHandling(): void {
    if (this.externalReloadStarted) {
      return;
    }
    this.externalReloadStarted = true;
    this.subscribeDiskReconciled((event) => {
      this.externalReload.handleDiskExternalChange(event);
    });
    this.subscribePathLifecycle((event) => {
      this.pathLifecycle.handlePathLifecycleEvent(event);
    });
  }

  async acceptExternalReload(documentId: DocumentId): Promise<void> {
    await this.externalReload.acceptExternalReload(documentId);
  }

  dismissExternalReload(documentId: DocumentId): void {
    this.externalReload.dismissExternalReload(documentId);
  }

  /**
   * Recreate a Missing document at its last-known path (P6-07).
   */
  async recreateDeletedDocument(documentId: DocumentId): Promise<boolean> {
    const session = findDocumentById(this.collection, documentId);
    if (
      !session ||
      !isDocumentMissing(session) ||
      !session.location ||
      isDocumentSaveBlocked(session)
    ) {
      return false;
    }

    const path = session.location.canonicalPath;
    const generation = this.bumpGeneration(documentId);
    const isCurrent = () => {
      const current = findDocumentById(this.collection, documentId);
      return (
        !this.isStale(documentId, generation) &&
        current?.location?.canonicalPath === path &&
        isDocumentMissing(current) &&
        !isDocumentSaveBlocked(current)
      );
    };

    try {
      const meta = await this.options.io.metadata(path);
      if (!isCurrent()) return false;
      if (meta.exists) {
        // File reappeared — promote to conflict rather than overwrite.
        await this.promoteRecreateToConflict(documentId, path, isCurrent);
        return false;
      }
    } catch (error) {
      // Non-file at path (directory) → InvalidPath from Rust metadata.
      if (error instanceof TauriInvokeError && error.dto.code === "INVALID_PATH") {
        this.notifyPathLifecycle(
          `external-recreate-dir:${documentId}`,
          "error",
          "files.externalRecreateIsDirectory",
        );
        return false;
      }
      // Fake / generic: treat as directory or hard failure.
      if (
        error instanceof Error &&
        /director|InvalidPath|invalid.path/i.test(error.message)
      ) {
        this.notifyPathLifecycle(
          `external-recreate-dir:${documentId}`,
          "error",
          "files.externalRecreateIsDirectory",
        );
        return false;
      }
      this.notifyPathLifecycle(
        `external-recreate:${documentId}`,
        "error",
        "files.externalRecreateFailed",
      );
      return false;
    }

    this.saveInFlight += 1;
    try {
      // SEC-P6-004 / TE-P6-001: re-stat immediately before null-fp create (TOCTOU).
      try {
        const metaAgain = await this.options.io.metadata(path);
        if (!isCurrent()) return false;
        if (metaAgain.exists) {
          await this.promoteRecreateToConflict(documentId, path, isCurrent);
          return false;
        }
      } catch (error) {
        if (error instanceof TauriInvokeError && error.dto.code === "INVALID_PATH") {
          this.notifyPathLifecycle(
            `external-recreate-dir:${documentId}`,
            "error",
            "files.externalRecreateIsDirectory",
          );
          return false;
        }
        if (
          error instanceof Error &&
          /director|InvalidPath|invalid.path/i.test(error.message)
        ) {
          this.notifyPathLifecycle(
            `external-recreate-dir:${documentId}`,
            "error",
            "files.externalRecreateIsDirectory",
          );
          return false;
        }
        this.notifyPathLifecycle(
          `external-recreate:${documentId}`,
          "error",
          "files.externalRecreateFailed",
        );
        return false;
      }

      const result = await this.options.io.saveAtomic({
        path,
        text: session.text,
        expectedFingerprint: null,
        encoding: session.encoding,
        lineEnding: session.lineEnding,
        hadFinalNewline: session.hadFinalNewline,
      });
      if (!isCurrent()) {
        return false;
      }
      const saved = reduceDocumentSession(session, {
        kind: "mark_saved",
        text: session.text,
        fingerprint: result.fingerprint,
        savedAtMs: Date.now(),
      });
      this.pathLifecycle.clearMapsForDocument(documentId, [path]);
      this.setCollection(updateDocument(this.collection, documentId, () => saved));
      await this.clearRecovery(documentId);
      this.autosaveScheduler.clearSuppression(documentId);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      if (isDiskChangedError(error)) {
        await this.promoteRecreateToConflict(documentId, path, isCurrent);
        return false;
      }
      this.notifyPathLifecycle(
        `external-recreate:${documentId}`,
        "error",
        "files.externalRecreateFailed",
      );
      return false;
    } finally {
      this.saveInFlight -= 1;
    }
  }

  /** File reappeared under Missing — promote to conflict; never null-fp overwrite. */
  private async promoteRecreateToConflict(
    documentId: DocumentId,
    path: string,
    isCurrent: () => boolean,
  ): Promise<void> {
    try {
      const result = await this.options.io.read(path);
      if (!isCurrent()) return;
      this.setCollection(
        updateDocument(this.collection, documentId, (current) =>
          reduceDocumentSession(current, {
            kind: "apply_external_change",
            event: {
              kind: "conflict_detected",
              baseText: current.baseText,
              localText: current.text,
              diskText: result.text,
              diskFingerprint: result.fingerprint,
            },
          }),
        ),
      );
      this.notifyPathLifecycle(
        `external-conflict:${documentId}`,
        "warning",
        "files.externalConflict",
      );
    } catch {
      this.notifyPathLifecycle(
        `external-recreate:${documentId}`,
        "error",
        "files.externalRecreateFailed",
      );
    }
  }

  private notifyPathLifecycle(
    id: string,
    level: "info" | "warning" | "error",
    key: string,
  ): void {
    this.notifications?.show({
      id,
      level,
      message: this.translate(key),
    });
  }

  setDocumentLayout(documentId: DocumentId, layout: DocumentLayoutState): void {
    if (!findDocumentById(this.collection, documentId)) {
      return;
    }
    this.collection = setDocumentLayout(this.collection, documentId, layout);
    this.emit();
  }

  subscribe(listener: DocumentServiceListener): () => void {
    this.listeners.add(listener);
    listener(this.collection);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeStartup(listener: DocumentStartupListener): () => void {
    this.startupListeners.add(listener);
    listener();
    return () => {
      this.startupListeners.delete(listener);
    };
  }

  getCollection(): DocumentCollection {
    return this.collection;
  }

  getRecent() {
    return this.recent;
  }

  getStartupPhase(): DocumentStartupPhase {
    return this.startupPhase;
  }

  getPendingRecoverySnapshots(): readonly RecoverySnapshotSummary[] {
    return this.pendingRecoverySnapshots;
  }

  getRecoveryRowErrors(): ReadonlyMap<string, string> {
    return this.recoveryRowErrors;
  }

  isSaveInFlight(): boolean {
    return this.saveInFlight > 0;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.collection);
    }
  }

  private emitStartup(): void {
    for (const listener of this.startupListeners) {
      listener();
    }
  }

  private setStartupPhase(phase: DocumentStartupPhase): void {
    this.startupPhase = phase;
    this.emitStartup();
  }

  private bumpGeneration(documentId: DocumentId): number {
    const next = (this.generations.get(documentId) ?? 0) + 1;
    this.generations.set(documentId, next);
    return next;
  }

  private isStale(documentId: DocumentId, generation: number): boolean {
    return this.generations.get(documentId) !== generation;
  }

  private bumpOperation(key: string): number {
    const next = (this.operationGenerations.get(key) ?? 0) + 1;
    this.operationGenerations.set(key, next);
    return next;
  }

  private bumpSessionGeneration(): number {
    this.sessionGeneration += 1;
    return this.sessionGeneration;
  }

  private isSessionStale(generation: number): boolean {
    return this.sessionGeneration !== generation;
  }

  private isOperationStale(key: string, generation: number): boolean {
    return this.operationGenerations.get(key) !== generation;
  }

  private isStartupReady(): boolean {
    return this.startupPhase === "ready";
  }

  private setCollection(collection: DocumentCollection): void {
    this.collection = collection;
    this.emit();
    if (this.isStartupReady()) {
      void this.persistSession(collection);
      void this.refreshOpenDocumentWatch(collection);
    }
    this.recoveryScheduler?.onDocumentsChanged(collection.documents);
    this.autosaveScheduler.onDocumentsChanged(collection.documents);
  }

  /** Mid-gate upserts: update memory + emit, never rewrite session.json. */
  private setCollectionSilent(collection: DocumentCollection): void {
    this.collection = collection;
    this.emit();
    this.recoveryScheduler?.onDocumentsChanged(collection.documents);
    this.autosaveScheduler.onDocumentsChanged(collection.documents);
  }

  private async clearRecovery(documentId: DocumentId): Promise<void> {
    await this.recoveryScheduler?.clearDocument(documentId);
  }

  private async refreshOpenDocumentWatch(
    collection: DocumentCollection,
  ): Promise<void> {
    if (!this.openDocumentWatch) {
      return;
    }
    // Never subscribe native watchers for browser virtual paths.
    const paths = collection.documents
      .map((doc) => doc.location?.canonicalPath)
      .filter(
        (path): path is string =>
          typeof path === "string" && path.length > 0 && !isWebFsPath(path),
      );
    await this.openDocumentWatch.syncOpenPaths(paths);
  }

  /**
   * P6-03 hook for external disk changes.
   */
  subscribeDiskReconciled(listener: DiskReconciledListener): () => void {
    if (!this.openDocumentWatch) {
      return () => undefined;
    }
    return this.openDocumentWatch.subscribeDiskReconciled(listener);
  }

  /**
   * P6-07 path lifecycle (delete / move / Missing reappear).
   */
  subscribePathLifecycle(listener: DiskReconciledListener): () => void {
    if (!this.openDocumentWatch) {
      return () => undefined;
    }
    return this.openDocumentWatch.subscribePathLifecycle(listener);
  }

  getLastExternalReconciled() {
    return this.openDocumentWatch?.getLastExternalReconciled() ?? null;
  }

  private async persistSession(collection: DocumentCollection): Promise<void> {
    const session: SessionStateV1 = {
      schemaVersion: 1,
      activeDocumentId: collection.activeDocumentId,
      documents: collection.tabOrder.map((documentId) => {
        const doc = findDocumentById(collection, documentId);
        const editorVisible = doc?.editorVisible ?? true;
        const previewVisible = doc?.previewVisible ?? true;
        return {
          documentId,
          canonicalPath: doc?.location?.canonicalPath ?? null,
          displayName: doc?.displayName ?? "Untitled",
          editorVisible,
          previewVisible,
          viewMode: deriveViewMode({ editorVisible, previewVisible }),
          isActive: documentId === collection.activeDocumentId,
        };
      }),
    };
    await this.options.session.saveSession(session);
    await this.options.session.saveRecent(this.recent);
  }

  /**
   * Enter startup probing (blocks openPath until ready). Called by document-store initialize.
   */
  beginStartup(): void {
    this.startupPhase = "probing";
    this.pendingRecoverySnapshots = [];
    this.recoveryRowErrors.clear();
    this.openPathQueue.length = 0;
    this.openBrowserFileQueue.length = 0;
    this.emitStartup();
  }

  /**
   * P6-09: probe recovery before session restore.
   * Returns whether the recovery UI gate should block.
   */
  async probeRecoveryStartup(): Promise<boolean> {
    if (this.startupPhase !== "probing" && this.startupPhase !== "recovery") {
      this.startupPhase = "probing";
    }
    this.setStartupPhase("probing");
    const recovery = this.options.recovery;
    if (!recovery) {
      return false;
    }
    const retentionDays = this.getRecoverySettings().retentionDays;
    try {
      const listed = await recovery.listSnapshots({ retentionDays });
      const sorted = sortRecoverySummaries(listed.snapshots);
      if (!shouldOfferRecoveryStartup(sorted)) {
        this.pendingRecoverySnapshots = [];
        this.recoveryRowErrors.clear();
        this.emitStartup();
        return false;
      }
      this.pendingRecoverySnapshots = sorted;
      this.recoveryRowErrors.clear();
      this.setStartupPhase("recovery");
      return true;
    } catch (error) {
      logRecoveryFailure("list", error);
      this.notifications?.show({
        id: RECOVERY_UNAVAILABLE_NOTIFICATION_ID,
        level: "warning",
        message: this.translate("files.recovery.unavailableNotification"),
      });
      // Stay in probing; store still calls completeRecoveryStartup() → ready.
      this.pendingRecoverySnapshots = [];
      this.recoveryRowErrors.clear();
      this.emitStartup();
      return false;
    }
  }

  async completeRecoveryStartup(): Promise<void> {
    this.setStartupPhase("restoring");
    await this.restoreSession();
    this.setStartupPhase("ready");
    await this.drainOpenPathQueue();
  }

  /**
   * Cold / post-gate session restore. Seeds from in-memory collection (D6).
   */
  async restoreSession(): Promise<void> {
    const [{ session }, { recent }] = await Promise.all([
      this.options.session.loadSession(),
      this.options.session.loadRecent(),
    ]);
    this.recent = recent;

    // D6: seed from recovered / Save As tabs — never wipe when non-empty.
    let collection =
      this.collection.documents.length > 0
        ? this.collection
        : EMPTY_DOCUMENT_COLLECTION;

    for (const entry of session.documents) {
      if (!entry.canonicalPath) {
        continue;
      }
      // D6.1 — skip if documentId already restored
      if (findDocumentById(collection, entry.documentId)) {
        continue;
      }
      // D6.2 — skip if path already open
      if (findDocumentByPath(collection, entry.canonicalPath)) {
        continue;
      }
      try {
        // webfs: never authorize / never pass to Rust (same gate as openPath).
        const authorized = isWebFsPath(entry.canonicalPath)
          ? entry.canonicalPath
          : await this.resolveExistingNativePath(entry.canonicalPath);
        const result = await this.options.io.read(authorized);
        const doc = reduceDocumentSession(createUntitledDocument(entry.documentId), {
          kind: "open_from_disk",
          id: entry.documentId,
          displayName: entry.displayName,
          canonicalPath: result.canonicalPath,
          displayPath: result.displayPath,
          text: result.text,
          encoding: result.encoding,
          lineEnding: result.lineEnding,
          hadFinalNewline: result.hadFinalNewline,
          fingerprint: result.fingerprint,
        });
        const withReadOnly = reduceDocumentSession(doc, {
          kind: "set_read_only",
          // WF-03/04: webfs restores never session-RO (Save-path handles writability).
          isReadOnly: isWebFsPath(entry.canonicalPath) ? false : result.isReadOnly,
        });
        const visibility = resolveSessionPaneVisibility(entry);
        const withView = reduceDocumentSession(withReadOnly, {
          kind: "set_pane_visibility",
          editorVisible: visibility.editorVisible,
          previewVisible: visibility.previewVisible,
        });
        collection = upsertDocument(collection, withView, { activate: false });
      } catch {
        this.recent = {
          ...this.recent,
          items: this.recent.items.map((item) =>
            item.canonicalPath === entry.canonicalPath
              ? { ...item, displayName: `${item.displayName} (missing)` }
              : item,
          ),
        };
      }
    }

    // D6.3 — active focus preference
    if (
      session.activeDocumentId &&
      findDocumentById(collection, session.activeDocumentId)
    ) {
      collection = focusDocument(collection, session.activeDocumentId);
    } else if (
      collection.activeDocumentId &&
      findDocumentById(collection, collection.activeDocumentId)
    ) {
      // keep recovery active
    } else if (collection.tabOrder[0]) {
      collection = focusDocument(collection, collection.tabOrder[0]);
    }

    this.collection = collection;
    this.emit();
    await this.persistSession(collection);
    await this.refreshOpenDocumentWatch(collection);
    this.recoveryScheduler?.onDocumentsChanged(collection.documents);
  }

  private removePendingSnapshot(snapshotId: string): void {
    this.pendingRecoverySnapshots = this.pendingRecoverySnapshots.filter(
      (s) => s.snapshotId !== snapshotId,
    );
    this.recoveryRowErrors.delete(snapshotId);
    this.emitStartup();
  }

  private async relistPendingSnapshots(): Promise<void> {
    const recovery = this.options.recovery;
    if (!recovery) {
      return;
    }
    try {
      const listed = await recovery.listSnapshots({
        retentionDays: this.getRecoverySettings().retentionDays,
      });
      this.pendingRecoverySnapshots = sortRecoverySummaries(listed.snapshots);
      this.emitStartup();
    } catch {
      // keep current pending list
    }
  }

  /**
   * Prefer snapshot.documentId only when it won't collide with an open tab
   * and no *other* pending recovery summary shares that id (sibling gen).
   * Sibling gens must keep their crash documentId so force-write demote
   * cannot GC the remaining generation.
   */
  private allocateRecoveryDocumentId(
    preferred: DocumentId,
    consumingSnapshotId: string,
  ): DocumentId {
    const hasSiblingPending = this.pendingRecoverySnapshots.some(
      (summary) =>
        summary.documentId === preferred && summary.snapshotId !== consumingSnapshotId,
    );
    if (hasSiblingPending || findDocumentById(this.collection, preferred)) {
      return createDocumentId();
    }
    return preferred;
  }

  private async attachRecoveryPath(canonicalPath: string | null): Promise<{
    location: DocumentLocation | null;
    diskFingerprint: import("../../domain/document/types").DiskFingerprint | null;
    baseText: string;
    pathUnavailable: boolean;
  }> {
    if (!canonicalPath) {
      return {
        location: null,
        diskFingerprint: null,
        baseText: "",
        pathUnavailable: false,
      };
    }
    try {
      const authorized = isWebFsPath(canonicalPath)
        ? canonicalPath
        : await this.resolveExistingNativePath(canonicalPath);
      const result = await this.options.io.read(authorized);
      return {
        location: {
          canonicalPath: result.canonicalPath,
          displayPath: result.displayPath,
        },
        diskFingerprint: result.fingerprint,
        baseText: result.text,
        pathUnavailable: false,
      };
    } catch {
      return {
        location: null,
        diskFingerprint: null,
        baseText: "",
        pathUnavailable: true,
      };
    }
  }

  /**
   * Forced durable rewrite that bypasses recoveryEnabled (D4.5.1).
   */
  private async forceWriteRecoverySnapshot(
    session: DocumentSession,
  ): Promise<{ contentHash: string; revision: number } | null> {
    const recovery = this.options.recovery;
    if (!recovery) {
      return null;
    }
    const retentionDays = this.getRecoverySettings().retentionDays;
    const revision = session.recoveryRevision;
    const expectedHash = await sha256HexUtf8(session.text);
    const result = await recovery.writeSnapshot({
      documentId: session.id,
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
    if (result.contentHash !== expectedHash) {
      return null;
    }
    return { contentHash: result.contentHash, revision };
  }

  async inspectRecoverySnapshot(
    snapshotId: string,
  ): Promise<RecoveryInspectResult | RecoveryInspectError> {
    const recovery = this.options.recovery;
    if (!recovery) {
      return {
        ok: false,
        snapshotId,
        messageKey: "files.recovery.startup.readFailed",
      };
    }
    try {
      const snapshot = await recovery.readSnapshot(snapshotId);
      const truncated = truncateRecoveryInspectText(snapshot.text);
      this.recoveryRowErrors.delete(snapshotId);
      this.emitStartup();
      return {
        ok: true,
        snapshot,
        truncated: truncated.truncated,
        text: truncated.text,
      };
    } catch {
      this.recoveryRowErrors.set(snapshotId, "files.recovery.startup.corrupt");
      this.emitStartup();
      await this.relistPendingSnapshots();
      return {
        ok: false,
        snapshotId,
        messageKey: "files.recovery.startup.corrupt",
      };
    }
  }

  async restoreFromRecoverySnapshot(snapshotId: string): Promise<boolean> {
    const recovery = this.options.recovery;
    if (!recovery || this.startupPhase !== "recovery") {
      return false;
    }

    let snapshot: RecoverySnapshot;
    try {
      snapshot = await recovery.readSnapshot(snapshotId);
    } catch {
      this.recoveryRowErrors.set(snapshotId, "files.recovery.startup.corrupt");
      this.emitStartup();
      await this.relistPendingSnapshots();
      return false;
    }

    const attach = await this.attachRecoveryPath(snapshot.canonicalPath);
    if (attach.pathUnavailable) {
      this.notifications?.show({
        id: `recovery-path-unavailable:${snapshotId}`,
        level: "info",
        message: this.translate("files.recovery.startup.pathUnavailable"),
      });
    }

    const id = this.allocateRecoveryDocumentId(snapshot.documentId, snapshotId);
    const session = reduceDocumentSession(createUntitledDocument(id), {
      kind: "restore_from_recovery",
      id,
      displayName: snapshot.displayName,
      text: snapshot.text,
      encoding: snapshot.encoding,
      lineEnding: snapshot.lineEnding,
      hadFinalNewline: snapshot.hadFinalNewline,
      location: attach.location,
      diskFingerprint: attach.diskFingerprint,
      baseText: attach.baseText,
      revision: snapshot.revision,
    });

    this.setCollectionSilent(
      upsertDocument(this.collection, session, { activate: true }),
    );

    const rollbackRestoredSession = (): void => {
      this.setCollectionSilent(removeDocument(this.collection, session.id));
    };

    if (!session.isDirty) {
      try {
        await recovery.deleteSnapshot({ snapshotId });
        this.removePendingSnapshot(snapshotId);
        return true;
      } catch {
        rollbackRestoredSession();
        this.notifications?.show({
          id: `recovery-delete-failed:${snapshotId}`,
          level: "error",
          message: this.translate("files.recovery.startup.deleteFailed"),
        });
        return false;
      }
    }

    try {
      const written = await this.forceWriteRecoverySnapshot(session);
      if (!written) {
        rollbackRestoredSession();
        this.notifications?.show({
          id: `recovery-rewrite-failed:${snapshotId}`,
          level: "error",
          message: this.translate("files.recovery.startup.restoreFailed"),
        });
        return false;
      }
      await recovery.deleteSnapshot({ snapshotId });
      this.removePendingSnapshot(snapshotId);
      return true;
    } catch {
      rollbackRestoredSession();
      this.notifications?.show({
        id: `recovery-rewrite-failed:${snapshotId}`,
        level: "error",
        message: this.translate("files.recovery.startup.restoreFailed"),
      });
      return false;
    }
  }

  async saveAsFromRecoverySnapshot(snapshotId: string): Promise<boolean> {
    const recovery = this.options.recovery;
    if (!recovery || this.startupPhase !== "recovery") {
      return false;
    }

    let snapshot: RecoverySnapshot;
    try {
      snapshot = await recovery.readSnapshot(snapshotId);
    } catch {
      this.recoveryRowErrors.set(snapshotId, "files.recovery.startup.corrupt");
      this.emitStartup();
      await this.relistPendingSnapshots();
      return false;
    }

    const defaultName = suggestDocumentFileName(snapshot.displayName);
    const nativePathSelection = this.nativePathSelectionEnabled(
      this.testOnlySaveLeaseSelector,
    );
    const lease = nativePathSelection
      ? import.meta.env.MODE === "test" && this.testOnlySaveLeaseSelector
        ? await this.testOnlySaveLeaseSelector("document.saveAs", defaultName)
        : await selectSaveLease("document.saveAs", defaultName)
      : null;
    const path = lease
      ? null
      : await this.options.dialogs.saveFile({
          defaultName,
          filters: isSvgFileName(defaultName)
            ? [...SVG_SAVE_FILTERS]
            : [...MARKDOWN_SAVE_FILTERS],
        });
    if (nativePathSelection && !lease) {
      return false;
    }
    if (!lease && !path) {
      return false;
    }

    try {
      const result = lease
        ? await this.saveTextWithLease(
            lease.leaseId,
            snapshot.text,
            snapshot.encoding,
            snapshot.lineEnding,
            snapshot.hadFinalNewline,
          )
        : await this.options.io.saveAtomic({
            path: await this.resolveExistingNativePath(path as string),
            text: snapshot.text,
            expectedFingerprint: null,
            encoding: snapshot.encoding,
            lineEnding: snapshot.lineEnding,
            hadFinalNewline: snapshot.hadFinalNewline,
          });

      await recovery.deleteSnapshot({ snapshotId });

      const id = this.allocateRecoveryDocumentId(snapshot.documentId, snapshotId);
      let session = reduceDocumentSession(createUntitledDocument(id), {
        kind: "open_from_disk",
        id,
        displayName: fileNameFromPath(result.canonicalPath),
        canonicalPath: result.canonicalPath,
        displayPath: fileNameFromPath(result.canonicalPath),
        text: snapshot.text,
        encoding: snapshot.encoding,
        lineEnding: snapshot.lineEnding,
        hadFinalNewline: snapshot.hadFinalNewline,
        fingerprint: result.fingerprint,
      });
      session = reduceDocumentSession(session, {
        kind: "mark_saved",
        text: snapshot.text,
        fingerprint: result.fingerprint,
        savedAtMs: Date.now(),
      });
      this.recent = touchRecentItem(this.recent, {
        canonicalPath: result.canonicalPath,
        displayName: session.displayName,
      });
      this.setCollectionSilent(
        upsertDocument(this.collection, session, { activate: true }),
      );
      this.removePendingSnapshot(snapshotId);
      return true;
    } catch {
      this.notifications?.show({
        id: `recovery-save-as-failed:${snapshotId}`,
        level: "error",
        message: this.translate("files.recovery.startup.saveAsFailed"),
      });
      return false;
    }
  }

  async discardRecoverySnapshot(snapshotId: string): Promise<boolean> {
    const recovery = this.options.recovery;
    if (!recovery || this.startupPhase !== "recovery") {
      return false;
    }
    try {
      await recovery.deleteSnapshot({ snapshotId });
      this.removePendingSnapshot(snapshotId);
      return true;
    } catch {
      // Quarantined / already missing — treat as success after re-list
      await this.relistPendingSnapshots();
      if (!this.pendingRecoverySnapshots.some((s) => s.snapshotId === snapshotId)) {
        this.recoveryRowErrors.delete(snapshotId);
        this.emitStartup();
        return true;
      }
      this.notifications?.show({
        id: `recovery-discard-failed:${snapshotId}`,
        level: "error",
        message: this.translate("files.recovery.startup.deleteFailed"),
      });
      return false;
    }
  }

  private async drainOpenPathQueue(): Promise<void> {
    const queued = this.openPathQueue.splice(0);
    for (const entry of queued) {
      try {
        await this.openPath(entry.path, entry.grantId);
      } catch (error) {
        // Same toast path as live openPath failures surfaced via CommandRegistry.
        notifyInvokeError(error, (key) => this.translate(key));
      }
    }
    await this.drainOpenBrowserFileQueue();
  }

  private async drainOpenBrowserFileQueue(): Promise<void> {
    const queued = this.openBrowserFileQueue.splice(0);
    for (const file of queued) {
      try {
        await this.openFromBrowserFile(file);
      } catch (error) {
        notifyInvokeError(error, (key) => this.translate(key));
      }
    }
  }

  createUntitled(): void {
    this.bumpSessionGeneration();
    const session = createUntitledDocument(createDocumentId());
    this.setCollection(upsertDocument(this.collection, session));
  }

  focusDocument(documentId: DocumentId): void {
    this.bumpSessionGeneration();
    this.setCollection(focusDocument(this.collection, documentId));
  }

  reorderTabs(fromIndex: number, toIndex: number): void {
    const tabOrder = [...this.collection.tabOrder];
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= tabOrder.length ||
      toIndex >= tabOrder.length
    ) {
      return;
    }
    const [moved] = tabOrder.splice(fromIndex, 1);
    if (!moved) {
      return;
    }
    tabOrder.splice(toIndex, 0, moved);
    this.setCollection({ ...this.collection, tabOrder });
  }

  applyChange(documentId: DocumentId, text: string): void {
    const existing = findDocumentById(this.collection, documentId);
    if (!existing || isDocumentInConflict(existing)) {
      return;
    }
    const generation = this.bumpGeneration(documentId);
    this.setCollection(
      updateDocument(this.collection, documentId, (session) => {
        if (this.isStale(documentId, generation)) {
          return session;
        }
        const next = reduceDocumentSession(session, { kind: "apply_change", text });
        const pending = this.pendingOriginalSaves.get(documentId);
        // Undo may match the old disk base while a different version is being
        // committed. Keep close prompts and recovery active until IO settles.
        if (!next.isDirty && pending && pending.text !== text) {
          return {
            ...next,
            isDirty: true,
            recoveryRevision: session.recoveryRevision + 1,
          };
        }
        return next;
      }),
    );
    // An undo (or a formatting toggle) can return to the exact saved text
    // without going through Save. Do not offer the undone edit at next launch.
    const current = findDocumentById(this.collection, documentId);
    if (
      existing.isDirty &&
      current &&
      !current.isDirty &&
      current.externalChange.kind === "none" &&
      current.text === current.baseText &&
      !this.isStale(documentId, generation)
    ) {
      void this.clearRecovery(documentId);
    }
  }

  /**
   * Apply a resolved three-way merge in-memory only (P6-05).
   * Copies conflict.diskFingerprint onto the session; does not call save.
   */
  applyMergedResolution(documentId: DocumentId, mergedText: string): boolean {
    const existing = findDocumentById(this.collection, documentId);
    if (!existing || existing.externalChange.kind !== "conflict") {
      return false;
    }
    // SEC-P6-003: refuse while Keep-local (or any save) is in flight — same gate as Accept.
    if (this.saveInFlight > 0) {
      return false;
    }
    const generation = this.bumpGeneration(documentId);
    this.setCollection(
      updateDocument(this.collection, documentId, (session) => {
        if (this.isStale(documentId, generation)) {
          return session;
        }
        return reduceDocumentSession(session, {
          kind: "resolve_conflict_merge",
          mergedText,
        });
      }),
    );
    this.autosaveScheduler.clearSuppression(documentId);
    return true;
  }

  /**
   * Keep local edits: atomic overwrite with conflict.diskFingerprint (P6-06).
   * Caller owns the destructive confirm UI.
   */
  async resolveConflictKeepLocal(documentId: DocumentId): Promise<boolean> {
    const session = findDocumentById(this.collection, documentId);
    if (!session || session.externalChange.kind !== "conflict" || !session.location) {
      return false;
    }

    const localText = session.externalChange.localText;
    const expectedFp = session.externalChange.diskFingerprint;
    const encoding = session.encoding;
    const lineEnding = session.lineEnding;
    const hadFinalNewline = localText.length === 0 || localText.endsWith("\n");
    const canonicalPath = session.location.canonicalPath;

    const generation = this.bumpGeneration(documentId);
    this.saveInFlight += 1;
    try {
      let result;
      try {
        result = await this.options.io.saveAtomic({
          path: canonicalPath,
          text: localText,
          expectedFingerprint: expectedFp,
          encoding,
          lineEnding,
          hadFinalNewline,
        });
      } catch (error) {
        this.notifyConflictResolution(
          `conflict-keep-local:${documentId}`,
          isDiskChangedError(error) ? "warning" : "error",
          isDiskChangedError(error)
            ? "files.conflict.overwriteFailedDiskChanged"
            : "files.conflict.overwriteFailed",
        );
        return false;
      }
      if (this.isStale(documentId, generation)) {
        return false;
      }
      // SEC-P6-003: Accept (or other) cleared conflict while we wrote — do not apply.
      const afterSave = findDocumentById(this.collection, documentId);
      if (!afterSave || afterSave.externalChange.kind !== "conflict") {
        return false;
      }
      this.setCollection(
        updateDocument(this.collection, documentId, (current) =>
          reduceDocumentSession(current, {
            kind: "resolve_conflict_keep_local",
            text: localText,
            fingerprint: result.fingerprint,
            hadFinalNewline,
            savedAtMs: Date.now(),
          }),
        ),
      );
      await this.clearRecovery(documentId);
      this.autosaveScheduler.clearSuppression(documentId);
      return true;
    } finally {
      this.saveInFlight -= 1;
    }
  }

  /**
   * Accept disk version in-memory only (P6-06). No saveAtomic.
   * Caller owns the destructive confirm UI.
   */
  async resolveConflictAcceptDisk(documentId: DocumentId): Promise<boolean> {
    const session = findDocumentById(this.collection, documentId);
    if (!session || session.externalChange.kind !== "conflict") {
      return false;
    }
    // SEC-P6-003: refuse while Keep-local (or any save) is in flight — prevents
    // Accept clearing SM then Keep writing local → memory≠disk.
    if (this.saveInFlight > 0) {
      return false;
    }
    // Belt-and-suspenders: invalidate any in-flight Keep that slips past the gate.
    this.bumpGeneration(documentId);
    this.setCollection(
      updateDocument(this.collection, documentId, (current) =>
        reduceDocumentSession(current, { kind: "resolve_conflict_accept_disk" }),
      ),
    );
    await this.clearRecovery(documentId);
    return true;
  }

  /**
   * Save local edits to a different path and retarget the tab (P6-06).
   * Caller owns the leave-original confirm UI; this owns the save dialog.
   */
  async resolveConflictSaveElsewhere(documentId: DocumentId): Promise<boolean> {
    const session = findDocumentById(this.collection, documentId);
    if (!session || session.externalChange.kind !== "conflict" || !session.location) {
      return false;
    }
    // SEC-P6-003: refuse while Keep (or any save) is in flight — clearing conflict here
    // would let Keep finish writing local over the original path after Save Elsewhere.
    if (this.saveInFlight > 0) {
      return false;
    }

    const originalCanonical = session.location.canonicalPath;
    const localText = session.externalChange.localText;
    const encoding = session.encoding;
    const lineEnding = session.lineEnding;
    const hadFinalNewline = localText.length === 0 || localText.endsWith("\n");

    const defaultName = suggestDocumentFileName(session.displayName);
    const nativePathSelection = this.nativePathSelectionEnabled(
      this.testOnlySaveLeaseSelector,
    );
    const lease = nativePathSelection
      ? import.meta.env.MODE === "test" && this.testOnlySaveLeaseSelector
        ? await this.testOnlySaveLeaseSelector(
            "document.saveAs",
            defaultName,
            originalCanonical,
          )
        : await selectSaveLease("document.saveAs", defaultName, originalCanonical)
      : null;
    const path = lease
      ? null
      : await this.options.dialogs.saveFile({
          defaultPath: originalCanonical,
          defaultName,
          filters: isSvgFileName(defaultName)
            ? [...SVG_SAVE_FILTERS]
            : [...MARKDOWN_SAVE_FILTERS],
        });
    if (nativePathSelection && !lease) {
      return false;
    }
    if (!lease && !path) {
      return false;
    }

    const authorized = lease
      ? null
      : await this.resolveExistingNativePath(path as string);
    if (authorized === originalCanonical) {
      this.notifyConflictResolution(
        `conflict-save-elsewhere-same:${documentId}`,
        "warning",
        "files.conflict.saveElsewhereSamePath",
      );
      return false;
    }

    const generation = this.bumpGeneration(documentId);
    this.saveInFlight += 1;
    try {
      let result;
      try {
        result = lease
          ? await this.saveTextWithLease(
              lease.leaseId,
              localText,
              encoding,
              lineEnding,
              hadFinalNewline,
            )
          : await this.options.io.saveAtomic({
              path: authorized as string,
              text: localText,
              expectedFingerprint: null,
              encoding,
              lineEnding,
              hadFinalNewline,
            });
      } catch {
        this.notifyConflictResolution(
          `conflict-save-elsewhere:${documentId}`,
          "error",
          "files.conflict.saveElsewhereFailed",
        );
        return false;
      }
      if (this.isStale(documentId, generation)) {
        return false;
      }
      let saved = reduceDocumentSession(session, {
        kind: "open_from_disk",
        id: session.id,
        displayName: fileNameFromPath(result.canonicalPath),
        canonicalPath: result.canonicalPath,
        displayPath: fileNameFromPath(result.canonicalPath),
        text: localText,
        encoding,
        lineEnding,
        hadFinalNewline,
        fingerprint: result.fingerprint,
      });
      saved = reduceDocumentSession(saved, {
        kind: "mark_saved",
        text: localText,
        fingerprint: result.fingerprint,
        savedAtMs: Date.now(),
      });
      saved = reduceDocumentSession(saved, {
        kind: "set_read_only",
        isReadOnly: false,
      });
      this.recent = touchRecentItem(this.recent, {
        canonicalPath: result.canonicalPath,
        displayName: saved.displayName,
      });
      this.setCollection(updateDocument(this.collection, documentId, () => saved));
      await this.clearRecovery(documentId);
      this.autosaveScheduler.clearSuppression(documentId);
      return true;
    } finally {
      this.saveInFlight -= 1;
    }
  }

  private notifyConflictResolution(
    id: string,
    level: "info" | "warning" | "error",
    key: string,
  ): void {
    if (!this.notifications) {
      return;
    }
    this.notifications.show({
      id,
      level,
      message: this.translate(key),
    });
  }

  /** UI pre-check for Keep local when disk fingerprint changed while confirm was open. */
  warnConflictDiskChangedBeforeCommit(documentId: DocumentId): void {
    this.notifyConflictResolution(
      `conflict-disk-changed-before:${documentId}`,
      "warning",
      "files.conflict.diskChangedBeforeCommit",
    );
  }

  async openPath(
    path: string,
    authorizationGrant?: string,
  ): Promise<DocumentSession | null> {
    if (!this.isStartupReady()) {
      this.openPathQueue.push({ path, grantId: authorizationGrant });
      return null;
    }

    if (!authorizationGrant) {
      const existing = findDocumentByPath(this.collection, path);
      if (existing) {
        this.setCollection(focusDocument(this.collection, existing.id));
        return existing;
      }
    }

    const operationKey = `open:${authorizationGrant ?? path}`;
    const operationGeneration = this.bumpOperation(operationKey);
    const sessionGeneration = this.sessionGeneration;

    // WF-03 critical: webfs: identity branch — skip authorize; browser IO only.
    if (!authorizationGrant && isWebFsPath(path)) {
      const result = await this.options.io.read(path);
      if (
        this.isOperationStale(operationKey, operationGeneration) ||
        this.isSessionStale(sessionGeneration)
      ) {
        return null;
      }

      const existingAfterRead = findDocumentByPath(
        this.collection,
        result.canonicalPath,
      );
      if (existingAfterRead) {
        this.setCollection(focusDocument(this.collection, existingAfterRead.id));
        return existingAfterRead;
      }

      const id = createDocumentId();
      let session = reduceDocumentSession(createUntitledDocument(id), {
        kind: "open_from_disk",
        id,
        displayName: fileNameFromPath(result.displayPath),
        canonicalPath: result.canonicalPath,
        displayPath: result.displayPath,
        text: result.text,
        encoding: result.encoding,
        lineEnding: result.lineEnding,
        hadFinalNewline: result.hadFinalNewline,
        fingerprint: result.fingerprint,
      });
      session = reduceDocumentSession(session, {
        kind: "set_read_only",
        // Folder opens are never session-RO; writable handle is a Save-path concern.
        isReadOnly: false,
      });

      this.recent = touchRecentItem(this.recent, {
        canonicalPath: result.canonicalPath,
        displayName: session.displayName,
      });

      this.setCollection(upsertDocument(this.collection, session));
      return session;
    }

    const authorized = authorizationGrant
      ? ""
      : await this.resolveExistingNativePath(path);

    // Re-check focus after authorize/canonical path (argv / ../ variants).
    if (!authorizationGrant) {
      const existingAuthorized = findDocumentByPath(this.collection, authorized);
      if (existingAuthorized) {
        this.setCollection(focusDocument(this.collection, existingAuthorized.id));
        return existingAuthorized;
      }
    }

    const result = authorizationGrant
      ? await this.options.io.read(authorized, authorizationGrant)
      : await this.options.io.read(authorized);
    if (
      this.isOperationStale(operationKey, operationGeneration) ||
      this.isSessionStale(sessionGeneration)
    ) {
      return null;
    }

    // Different native grants can resolve to the same file (cold/warm Finder
    // requests or a recovered tab). Preserve its unsaved buffer and pane choice.
    const existingAfterRead = findDocumentByPath(this.collection, result.canonicalPath);
    if (existingAfterRead) {
      this.setCollection(focusDocument(this.collection, existingAfterRead.id));
      return existingAfterRead;
    }

    const id = createDocumentId();
    let session = reduceDocumentSession(createUntitledDocument(id), {
      kind: "open_from_disk",
      id,
      displayName: fileNameFromPath(result.displayPath),
      canonicalPath: result.canonicalPath,
      displayPath: result.displayPath,
      text: result.text,
      encoding: result.encoding,
      lineEnding: result.lineEnding,
      hadFinalNewline: result.hadFinalNewline,
      fingerprint: result.fingerprint,
    });
    session = reduceDocumentSession(session, {
      kind: "set_read_only",
      isReadOnly: result.isReadOnly,
    });

    this.recent = touchRecentItem(this.recent, {
      canonicalPath: result.canonicalPath,
      displayName: session.displayName,
    });

    this.setCollection(upsertDocument(this.collection, session));
    return session;
  }

  /** Open a Rust-owned startup/drop grant without receiving a renderer path. */
  async openTrustedGrant(
    grantId: string,
    _displayName?: string,
  ): Promise<DocumentSession | null> {
    return this.openPath("", grantId);
  }

  /**
   * Open a browser-picked Markdown file into a named in-memory buffer
   * (`location: null`). Hard-rejects oversized files before calling `text()`.
   * When startup is not ready, queues like `openPath` and drains on ready.
   */
  async openFromBrowserFile(file: PickedMarkdownFile): Promise<DocumentSession | null> {
    if (file.size > HARD_MAX_BYTES) {
      throw new WebOpenTooLargeError();
    }

    if (!this.isStartupReady()) {
      this.openBrowserFileQueue.push(file);
      return null;
    }

    const rawText = await file.text();
    const { lineEnding, hadFinalNewline } = detectLineEndings(rawText);
    const text = normalizeToLf(rawText);
    const displayName = fileNameFromPath(file.name) || "Untitled.md";

    const id = createDocumentId();
    const session = reduceDocumentSession(createUntitledDocument(id), {
      kind: "open_from_memory",
      id,
      displayName,
      text,
      encoding: "utf-8",
      lineEnding,
      hadFinalNewline,
    });

    this.setCollection(upsertDocument(this.collection, session));
    return session;
  }

  /** Open multiple browser-picked files sequentially (drop / multi-select). */
  async openFromBrowserFiles(files: readonly PickedMarkdownFile[]): Promise<void> {
    for (const file of files) {
      await this.openFromBrowserFile(file);
    }
  }

  async openDialog(): Promise<DocumentSession | null> {
    const picker = this.options.browserFilePicker;
    if (picker) {
      // Do not open the native picker during probing/recovery — avoids a pick
      // that cannot be applied yet. Direct openFromBrowserFile still queues.
      if (!this.isStartupReady()) {
        return null;
      }
      const files = await picker.pickMarkdownFiles({ multiple: false });
      if (!files || files.length === 0) {
        return null;
      }
      return this.openFromBrowserFile(files[0]!);
    }

    if (!this.nativePathSelectionEnabled(this.testOnlyNativeFileSelector)) {
      const paths = await this.options.dialogs.openFile({ multiple: false });
      return paths?.[0] ? this.openPath(paths[0]) : null;
    }
    const selected =
      import.meta.env.MODE === "test" && this.testOnlyNativeFileSelector
        ? await this.testOnlyNativeFileSelector()
        : await selectNativeFile();
    if (!selected) {
      return null;
    }
    return this.openTrustedGrant(selected.grantId, selected.displayName);
  }

  async openDroppedPaths(paths: readonly string[]): Promise<void> {
    if (isTauri()) {
      return;
    }
    for (const path of paths) {
      if (!isOpenableTextDocumentName(path)) {
        continue;
      }
      await this.openPath(path);
    }
  }

  /** A failed reply may follow a successful atomic replace. */
  private async originalIsUnchanged(
    session: DocumentSession,
    path: string,
  ): Promise<boolean> {
    const expected = session.diskFingerprint;
    if (!expected) return false;
    try {
      const disk = await this.options.io.read(path);
      return (
        disk.canonicalPath === path &&
        disk.text === session.baseText &&
        disk.fingerprint.contentHash === expected.contentHash &&
        disk.fingerprint.byteLength === expected.byteLength &&
        disk.fingerprint.modifiedAtMs === expected.modifiedAtMs &&
        disk.fingerprint.fileId === expected.fileId
      );
    } catch {
      return false;
    }
  }

  private async writeOriginal(
    session: DocumentSession,
    path: string,
  ): Promise<boolean> {
    const { id, text } = session;
    const pending = this.pendingOriginalSaves.get(id) ?? { text, writes: 0 };
    this.pendingOriginalSaves.set(id, pending);
    pending.writes++;
    const currentOriginal = () => {
      const current = findDocumentById(this.collection, id);
      // A watcher, Save As, or close can supersede this write without editing
      // the buffer. Only advance the exact disk baseline we wrote against.
      return current &&
        current.location === session.location &&
        current.diskFingerprint === session.diskFingerprint &&
        current.externalChange === session.externalChange &&
        !isDocumentSaveBlocked(current)
        ? current
        : null;
    };
    let result;
    try {
      result = await this.options.io.saveAtomic({
        path,
        text,
        expectedFingerprint: session.diskFingerprint,
        encoding: session.encoding,
        lineEnding: session.lineEnding,
        hadFinalNewline: session.hadFinalNewline,
      });
    } catch (error) {
      const current = currentOriginal();
      if (
        pending.writes === 1 &&
        !isDiskChangedError(error) &&
        current?.isDirty &&
        current.text === current.baseText &&
        current.externalChange.kind === "none" &&
        (await this.originalIsUnchanged(session, path)) &&
        currentOriginal() === current &&
        pending.writes === 1
      ) {
        // An unsuccessful write leaves an undo at the original disk version.
        const clean = reduceDocumentSession(current, {
          kind: "apply_change",
          text: current.text,
        });
        this.setCollection(updateDocument(this.collection, id, () => clean));
        if (findDocumentById(this.collection, id) === clean)
          await this.clearRecovery(id);
      }
      throw error;
    } finally {
      if (--pending.writes === 0) this.pendingOriginalSaves.delete(id);
    }
    const current = currentOriginal();
    if (!current || result.canonicalPath !== path) return false;
    const saved = reduceDocumentSession(current, {
      kind: "mark_saved",
      text,
      fingerprint: result.fingerprint,
      savedAtMs: Date.now(),
    });
    // The write succeeded even if the editor generation changed. Preserve
    // newer text in one publication, without exposing an intermediate clean tab.
    const next =
      current.text === text
        ? saved
        : reduceDocumentSession(saved, { kind: "apply_change", text: current.text });
    this.setCollection(updateDocument(this.collection, id, () => next));
    if (next.isDirty || findDocumentById(this.collection, id) !== next) return false;
    await this.clearRecovery(id);
    const latest = findDocumentById(this.collection, id);
    return (
      !!latest &&
      !latest.isDirty &&
      latest.diskFingerprint === result.fingerprint &&
      latest.externalChange.kind === "none"
    );
  }

  async saveDocument(documentId: DocumentId): Promise<boolean> {
    const session = findDocumentById(this.collection, documentId);
    if (!session || isDocumentSaveBlocked(session)) {
      return false;
    }

    if (!session.location) {
      return this.saveDocumentAs(documentId);
    }

    // Ordinary save while Missing = Recreate (P6-07 D3.3).
    if (isDocumentMissing(session)) {
      return this.recreateDeletedDocument(documentId);
    }

    // Never issue different versions against the same old fingerprint.
    const pending = this.pendingOriginalSaves.get(documentId);
    if (pending && pending.text !== session.text) return false;
    const generation = this.bumpGeneration(documentId);
    this.saveInFlight += 1;
    try {
      try {
        if (
          !(await this.writeOriginal(session, session.location.canonicalPath)) ||
          this.isStale(documentId, generation)
        )
          return false;
        this.autosaveScheduler.clearSuppression(documentId);
        return true;
      } catch (error) {
        if (isBrowserNoWritableHandleError(error)) {
          if (this.isStale(documentId, generation)) {
            return false;
          }
          return this.dispatchDownloadAndClearDirty(documentId, session, generation);
        }
        throw error;
      }
    } finally {
      this.saveInFlight -= 1;
    }
  }

  async saveDocumentAs(documentId: DocumentId): Promise<boolean> {
    const session = findDocumentById(this.collection, documentId);
    if (!session || isDocumentSaveBlocked(session)) {
      return false;
    }

    const defaultName = suggestDocumentFileName(session.displayName);

    if (!isTauri()) {
      return this.saveDocumentAsBrowser(documentId, session, defaultName);
    }

    const nativePathSelection = this.nativePathSelectionEnabled(
      this.testOnlySaveLeaseSelector,
    );
    if (!nativePathSelection) {
      const path = await this.options.dialogs.saveFile({
        defaultPath: session.location?.canonicalPath,
        defaultName,
        filters: isSvgFileName(defaultName)
          ? [...SVG_SAVE_FILTERS]
          : [...MARKDOWN_SAVE_FILTERS],
      });
      if (!path) {
        return false;
      }
      const authorized = await this.resolveExistingNativePath(path);
      const generation = this.bumpGeneration(documentId);
      this.saveInFlight += 1;
      try {
        const result = await this.options.io.saveAtomic({
          path: authorized,
          text: session.text,
          expectedFingerprint: null,
          encoding: session.encoding,
          lineEnding: session.lineEnding,
          hadFinalNewline: session.hadFinalNewline,
        });
        if (this.isStale(documentId, generation)) {
          return false;
        }
        return this.retargetAfterSaveAs(documentId, session, result, generation);
      } finally {
        this.saveInFlight -= 1;
      }
    }

    const lease =
      import.meta.env.MODE === "test" && this.testOnlySaveLeaseSelector
        ? await this.testOnlySaveLeaseSelector("document.saveAs", defaultName)
        : await selectSaveLease("document.saveAs", defaultName);
    if (!lease) {
      return false;
    }
    const generation = this.bumpGeneration(documentId);
    this.saveInFlight += 1;
    try {
      if (!this.options.io.saveAsAtomic) {
        return false;
      }
      const result = await this.options.io.saveAsAtomic({
        leaseId: lease.leaseId,
        text: session.text,
        encoding: session.encoding,
        lineEnding: session.lineEnding,
        hadFinalNewline: session.hadFinalNewline,
      });
      if (this.isStale(documentId, generation)) {
        return false;
      }
      return this.retargetAfterSaveAs(documentId, session, result, generation);
    } finally {
      this.saveInFlight -= 1;
    }
  }

  /**
   * Optional original-file autosave (P6-10). Never opens Save As or recreates Missing.
   */
  async autosaveDocument(documentId: DocumentId): Promise<AutosaveAttemptResult> {
    if (this.startupPhase !== "ready") {
      return { kind: "skipped", reason: "not_ready" };
    }
    if (!this.getAutosaveSettings().enabled) {
      return { kind: "skipped", reason: "disabled" };
    }
    if (this.autosaveScheduler.isSuppressed(documentId)) {
      return { kind: "skipped", reason: "suppressed" };
    }

    const session = findDocumentById(this.collection, documentId);
    if (
      !session ||
      !isAutosaveEligible(session) ||
      isDocumentSaveBlocked(session) ||
      !session.location
    ) {
      return { kind: "skipped", reason: "ineligible" };
    }

    if (this.saveInFlight > 0) {
      return { kind: "skipped", reason: "in_flight" };
    }

    const generation = this.bumpGeneration(documentId);
    this.saveInFlight += 1;
    try {
      try {
        if (
          !(await this.writeOriginal(session, session.location.canonicalPath)) ||
          this.isStale(documentId, generation)
        ) {
          return { kind: "skipped", reason: "stale" };
        }
        return { kind: "saved" };
      } catch (error) {
        if (this.isStale(documentId, generation)) {
          return { kind: "skipped", reason: "stale" };
        }
        if (isBrowserNoWritableHandleError(error)) {
          // Explicit Save still downloads; autosave stays silent (no toast).
          return { kind: "skipped", reason: "no_writable_handle" };
        }
        if (isDiskChangedError(error) && session.location) {
          try {
            const disk = await this.options.io.read(session.location.canonicalPath);
            if (!this.isStale(documentId, generation)) {
              this.setCollection(
                updateDocument(this.collection, documentId, (current) =>
                  reduceDocumentSession(current, {
                    kind: "apply_external_change",
                    event: {
                      kind: "conflict_detected",
                      baseText: current.baseText,
                      localText: current.text,
                      diskText: disk.text,
                      diskFingerprint: disk.fingerprint,
                    },
                  }),
                ),
              );
            }
          } catch {
            // Leave dirty session as-is; scheduler still suppresses + notifies.
          }
          return {
            kind: "failed",
            error,
            code: "DISK_CHANGED",
          };
        }
        return {
          kind: "failed",
          error,
          code: error instanceof TauriInvokeError ? error.dto.code : undefined,
        };
      }
    } finally {
      this.saveInFlight -= 1;
    }
  }

  private async saveDocumentAsBrowser(
    documentId: DocumentId,
    session: DocumentSession,
    defaultName: string,
  ): Promise<boolean> {
    const picked = await pickSaveFileHandle({ suggestedName: defaultName });
    if (picked.kind === "cancelled") {
      return false;
    }

    if (picked.kind === "picked") {
      // Register only for the write attempt; drop orphan root if saveAtomic fails.
      const path = webFsHandleStore.registerStandaloneFileHandle(picked.handle);
      const rootPath = webFsRootPath(path);
      const generation = this.bumpGeneration(documentId);
      this.saveInFlight += 1;
      try {
        const result = await this.options.io.saveAtomic({
          path,
          text: session.text,
          expectedFingerprint: null,
          encoding: session.encoding,
          lineEnding: session.lineEnding,
          hadFinalNewline: session.hadFinalNewline,
        });
        if (this.isStale(documentId, generation)) {
          return false;
        }
        return this.retargetAfterSaveAs(documentId, session, result, generation);
      } catch (error) {
        if (rootPath) {
          webFsHandleStore.removeRoot(rootPath);
        }
        throw error;
      } finally {
        this.saveInFlight -= 1;
      }
    }

    // Unsupported picker → download fallback (same as no writable handle).
    const generation = this.bumpGeneration(documentId);
    this.saveInFlight += 1;
    try {
      return this.dispatchDownloadAndClearDirty(documentId, session, generation);
    } finally {
      this.saveInFlight -= 1;
    }
  }

  private async retargetAfterSaveAs(
    documentId: DocumentId,
    session: DocumentSession,
    result: {
      readonly fingerprint: import("../../domain/document/types").DiskFingerprint;
      readonly canonicalPath: string;
    },
    generation: number,
  ): Promise<boolean> {
    if (this.isStale(documentId, generation)) {
      return false;
    }
    let saved = reduceDocumentSession(session, {
      kind: "open_from_disk",
      id: session.id,
      displayName: fileNameFromPath(result.canonicalPath),
      canonicalPath: result.canonicalPath,
      displayPath: fileNameFromPath(result.canonicalPath),
      text: session.text,
      encoding: session.encoding,
      lineEnding: session.lineEnding,
      hadFinalNewline: session.hadFinalNewline,
      fingerprint: result.fingerprint,
    });
    saved = reduceDocumentSession(saved, {
      kind: "mark_saved",
      text: session.text,
      fingerprint: result.fingerprint,
      savedAtMs: Date.now(),
    });
    saved = reduceDocumentSession(saved, {
      kind: "set_read_only",
      isReadOnly: false,
    });
    this.recent = touchRecentItem(this.recent, {
      canonicalPath: result.canonicalPath,
      displayName: saved.displayName,
    });
    const clearPaths = [result.canonicalPath];
    if (session.location) {
      clearPaths.push(session.location.canonicalPath);
    }
    this.pathLifecycle.clearMapsForDocument(documentId, clearPaths);
    this.setCollection(updateDocument(this.collection, documentId, () => saved));
    await this.clearRecovery(documentId);
    this.autosaveScheduler.clearSuppression(documentId);
    return true;
  }

  /**
   * Download fallback when no FSA write handle. Clears dirty after dispatch.
   * Residual: browser may cancel the download UI after dispatch — buffer still cleared.
   */
  private async dispatchDownloadAndClearDirty(
    documentId: DocumentId,
    session: DocumentSession,
    generation: number,
  ): Promise<boolean> {
    const suggested = suggestDocumentFileName(session.displayName);
    const serialized = serializeTextForWrite(
      session.text,
      session.lineEnding,
      session.hadFinalNewline,
    );
    downloadTextFile(suggested, serialized);
    if (this.isStale(documentId, generation)) {
      return false;
    }
    const contentHash = await sha256HexUtf8(serialized);
    const fingerprint = {
      byteLength: new TextEncoder().encode(serialized).length,
      modifiedAtMs: Date.now(),
      contentHash,
    };
    const saved = reduceDocumentSession(session, {
      kind: "mark_saved",
      text: session.text,
      fingerprint,
      savedAtMs: Date.now(),
    });
    this.setCollection(updateDocument(this.collection, documentId, () => saved));
    await this.clearRecovery(documentId);
    this.autosaveScheduler.clearSuppression(documentId);
    return true;
  }

  /**
   * Save every dirty non-conflicted document (FR-FILE-008).
   * Conflicted dirty docs are skipped — callers may toast `skippedConflicts`.
   */
  async saveAll(): Promise<{ allSaved: boolean; skippedConflicts: number }> {
    let allSaved = true;
    let skippedConflicts = 0;
    for (const doc of this.collection.documents) {
      if (!doc.isDirty) {
        continue;
      }
      if (isDocumentInConflict(doc)) {
        skippedConflicts += 1;
        continue;
      }
      const saved = await this.saveDocument(doc.id);
      allSaved = allSaved && saved;
    }
    return { allSaved, skippedConflicts };
  }

  closeDocument(documentId: DocumentId): void {
    const session = findDocumentById(this.collection, documentId);
    if (session?.location) {
      this.pathLifecycle.clearMapsForDocument(documentId, [
        session.location.canonicalPath,
      ]);
    }
    void this.clearRecovery(documentId);
    this.autosaveScheduler.clearSuppression(documentId);
    clearRemoteImageAllowlist(documentId);
    this.bumpGeneration(documentId);
    this.bumpSessionGeneration();
    this.setCollection(removeDocument(this.collection, documentId));
  }

  setPaneVisibility(documentId: DocumentId, visibility: PaneVisibility): void {
    this.setCollection(
      updateDocument(this.collection, documentId, (session) =>
        reduceDocumentSession(session, {
          kind: "set_pane_visibility",
          editorVisible: visibility.editorVisible,
          previewVisible: visibility.previewVisible,
        }),
      ),
    );
  }

  toggleEditorPane(documentId: DocumentId): void {
    this.setCollection(
      updateDocument(this.collection, documentId, (session) =>
        reduceDocumentSession(session, { kind: "toggle_editor_pane" }),
      ),
    );
  }

  togglePreviewPane(documentId: DocumentId): void {
    this.setCollection(
      updateDocument(this.collection, documentId, (session) =>
        reduceDocumentSession(session, { kind: "toggle_preview_pane" }),
      ),
    );
  }

  getActiveDocument(): DocumentSession | null {
    return getActiveDocument(this.collection);
  }

  async openRecent(canonicalPath: string): Promise<DocumentSession | null> {
    return this.openPath(canonicalPath);
  }

  private async resolveExistingNativePath(path: string): Promise<string> {
    // Test-only seam; production never injects or calls a renderer path grant.
    if (import.meta.env.MODE === "test" && this.testOnlyPathResolver) {
      return this.testOnlyPathResolver(path);
    }
    return path;
  }

  private nativePathSelectionEnabled(selector: unknown): boolean {
    return isTauri() && (import.meta.env.MODE !== "test" || Boolean(selector));
  }

  private async saveTextWithLease(
    leaseId: string,
    text: string,
    encoding: SupportedEncoding,
    lineEnding: LineEnding,
    hadFinalNewline: boolean,
  ) {
    if (!this.options.io.saveAsAtomic) {
      throw new Error("Native Save As is not wired");
    }
    return this.options.io.saveAsAtomic({
      leaseId,
      text,
      encoding,
      lineEnding,
      hadFinalNewline,
    });
  }

  applyFileOperationResult(previousPath: string, result: FileOperationResult): void {
    this.setCollection(
      applyFileOperationToDocuments(this.collection, previousPath, result),
    );
  }
}
