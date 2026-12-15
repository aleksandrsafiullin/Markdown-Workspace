import { create } from "zustand";
import { closeCoordinator } from "./close-coordinator";
import { DocumentService, type DocumentStartupPhase } from "./document-service";
import type { DocumentCollection } from "../../domain/document/document-collection";
import type { DocumentId } from "../../domain/document/types";
import type { RecentItemsV1 } from "../../domain/session/session-state-v1";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import type { CleanExternalChange } from "../../domain/settings/app-settings-v1";
import type { RecoverySnapshotSummary } from "../../domain/recovery/recovery-types";
import { documentIoAdapter } from "../../infrastructure/tauri/document-io-adapter";
import { dialogAdapter } from "../../infrastructure/tauri/dialog-adapter";
import { sessionStore } from "../../infrastructure/tauri/session-store";
import { fileWatchAdapter } from "../../infrastructure/tauri/file-watch-adapter";
import { fileWatchReconcileAdapter } from "../../infrastructure/tauri/file-watch-reconcile-adapter";
import { recoveryAdapter } from "../../infrastructure/tauri/recovery-adapter";
import { browserDocumentIoAdapter } from "../../infrastructure/browser/browser-document-io-adapter";
import { browserFilePickerAdapter } from "../../infrastructure/browser/browser-file-picker-adapter";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import { createFileWatchService } from "../watch/file-watch-service";
import { i18n } from "../../infrastructure/localization/init-i18n";
import { notifyInvokeError } from "../notifications/notify-invoke-error";
import type { NotificationCoordinator } from "../notifications/notification-coordinator";
import type { PickedMarkdownFile } from "../ports/browser-file-picker-port";
import type { RecoveryProtectionAggregate } from "../../domain/recovery/recovery-protection-status";
import { useSyncExternalStore } from "react";

const openFileWatchService = createFileWatchService(fileWatchAdapter);

let cleanExternalChange: CleanExternalChange =
  DEFAULT_APP_SETTINGS_V1.files.cleanExternalChange;

let getRecoverySettingsLive = () => ({
  enabled: DEFAULT_APP_SETTINGS_V1.files.recoveryEnabled,
  idleMs: DEFAULT_APP_SETTINGS_V1.files.recoveryIdleMs,
  retentionDays: DEFAULT_APP_SETTINGS_V1.files.recoveryRetentionDays,
});

let getAutosaveSettingsLive = () => ({
  enabled: DEFAULT_APP_SETTINGS_V1.files.autosaveOriginal,
  idleMs: DEFAULT_APP_SETTINGS_V1.files.autosaveIdleMs,
});

const documentService = new DocumentService({
  // Web: browser DocumentIoPort over shared webFsHandleStore; desktop: Tauri IO.
  io: isTauri() ? documentIoAdapter : browserDocumentIoAdapter,
  dialogs: dialogAdapter,
  session: sessionStore,
  // Web-only: leave unset on Tauri so Open stays dialogs → openPath.
  ...(isTauri() ? {} : { browserFilePicker: browserFilePickerAdapter }),
  fileWatch: openFileWatchService,
  fileWatchReconcile: fileWatchReconcileAdapter,
  getCleanExternalChange: () => cleanExternalChange,
  translate: (key, opts) =>
    String(i18n.t(key as "files.autosave.failedNotification", opts)),
  recovery: isTauri() ? recoveryAdapter : undefined,
  getRecoverySettings: () => getRecoverySettingsLive(),
  getAutosaveSettings: () => getAutosaveSettingsLive(),
});

// Block openPath until initialize completes the recovery gate.
documentService.beginStartup();
documentService.startExternalChangeHandling();

export function wireExternalReloadRuntime(config: {
  readonly getCleanExternalChange?: () => CleanExternalChange;
  readonly notifications?: NotificationCoordinator | null;
  readonly getRecoverySettings?: () => {
    enabled: boolean;
    idleMs: number;
    retentionDays: number;
  };
  readonly getAutosaveSettings?: () => {
    enabled: boolean;
    idleMs: number;
  };
}): void {
  if (config.getCleanExternalChange) {
    const getter = config.getCleanExternalChange;
    cleanExternalChange = getter();
    documentService.configureExternalReload({
      getCleanExternalChange: () => {
        cleanExternalChange = getter();
        return cleanExternalChange;
      },
    });
  }
  if (config.notifications !== undefined) {
    documentService.configureExternalReload({
      notifications: config.notifications,
    });
  }
  if (config.getRecoverySettings) {
    getRecoverySettingsLive = config.getRecoverySettings;
  }
  if (config.getAutosaveSettings) {
    getAutosaveSettingsLive = config.getAutosaveSettings;
  }
}

// useSyncExternalStore requires referentially stable snapshots without a native scheduler.
const CLEAN_RECOVERY: RecoveryProtectionAggregate = { kind: "clean" };

export function useRecoveryProtectionStatus(): RecoveryProtectionAggregate {
  const scheduler = documentService.getRecoveryScheduler();
  return useSyncExternalStore(
    (onStoreChange) => {
      if (!scheduler) {
        return () => undefined;
      }
      return scheduler.protection.subscribe(() => {
        onStoreChange();
      });
    },
    () => scheduler?.protection.getAggregate() ?? CLEAN_RECOVERY,
    () => CLEAN_RECOVERY,
  );
}

export interface DocumentStoreState {
  readonly collection: DocumentCollection;
  readonly recent: RecentItemsV1;
  readonly initialized: boolean;
  readonly startupPhase: DocumentStartupPhase;
  readonly pendingRecoverySnapshots: readonly RecoverySnapshotSummary[];
  readonly recoveryRowErrors: Readonly<Record<string, string>>;
  readonly initialize: () => Promise<void>;
  readonly completeRecoveryStartup: () => Promise<void>;
  readonly restoreFromRecoverySnapshot: (snapshotId: string) => Promise<boolean>;
  readonly saveAsFromRecoverySnapshot: (snapshotId: string) => Promise<boolean>;
  readonly discardRecoverySnapshot: (snapshotId: string) => Promise<boolean>;
  readonly createUntitled: () => void;
  readonly focusDocument: (documentId: DocumentId) => void;
  readonly reorderTabs: (fromIndex: number, toIndex: number) => void;
  readonly applyChange: (documentId: DocumentId, text: string) => void;
  readonly applyMergedResolution: (
    documentId: DocumentId,
    mergedText: string,
  ) => boolean;
  readonly resolveConflictKeepLocal: (documentId: DocumentId) => Promise<boolean>;
  readonly resolveConflictAcceptDisk: (documentId: DocumentId) => Promise<boolean>;
  readonly resolveConflictSaveElsewhere: (documentId: DocumentId) => Promise<boolean>;
  readonly openDialog: () => Promise<void>;
  readonly openPath: (path: string) => Promise<void>;
  readonly openDroppedPaths: (paths: readonly string[]) => Promise<void>;
  readonly openFromBrowserFiles: (
    files: readonly PickedMarkdownFile[],
  ) => Promise<void>;
  readonly saveActive: () => Promise<void>;
  readonly saveDocument: (documentId: DocumentId) => Promise<void>;
  readonly saveDocumentAs: (documentId: DocumentId) => Promise<void>;
  readonly saveAll: () => Promise<void>;
  readonly closeDocument: (documentId: DocumentId) => void;
  readonly setPaneVisibility: (
    documentId: DocumentId,
    visibility: import("../../domain/document/pane-visibility").PaneVisibility,
  ) => void;
  readonly toggleEditorPane: (documentId: DocumentId) => void;
  readonly togglePreviewPane: (documentId: DocumentId) => void;
  readonly openRecent: (path: string) => Promise<void>;
  readonly acceptExternalReload: (documentId: DocumentId) => Promise<void>;
  readonly dismissExternalReload: (documentId: DocumentId) => void;
  readonly setDocumentLayout: (
    documentId: DocumentId,
    layout: import("../../domain/document/document-collection").DocumentLayoutState,
  ) => void;
  readonly service: DocumentService;
}

function syncStartupFields(): {
  startupPhase: DocumentStartupPhase;
  pendingRecoverySnapshots: readonly RecoverySnapshotSummary[];
  recoveryRowErrors: Readonly<Record<string, string>>;
  initialized: boolean;
} {
  const startupPhase = documentService.getStartupPhase();
  const errors: Record<string, string> = {};
  for (const [id, key] of documentService.getRecoveryRowErrors()) {
    errors[id] = key;
  }
  return {
    startupPhase,
    pendingRecoverySnapshots: documentService.getPendingRecoverySnapshots(),
    recoveryRowErrors: errors,
    initialized: startupPhase === "ready",
  };
}

let unsubscribe: (() => void) | null = null;
let unsubscribeStartup: (() => void) | null = null;
let initializeInFlight: Promise<void> | null = null;

export const useDocumentStore = create<DocumentStoreState>((set, get) => {
  if (!unsubscribe) {
    unsubscribe = documentService.subscribe((collection) => {
      set({
        collection,
        recent: documentService.getRecent(),
      });
    });
  }
  if (!unsubscribeStartup) {
    unsubscribeStartup = documentService.subscribeStartup(() => {
      set(syncStartupFields());
    });
  }

  return {
    collection: documentService.getCollection(),
    recent: documentService.getRecent(),
    initialized: false,
    startupPhase: "probing",
    pendingRecoverySnapshots: [],
    recoveryRowErrors: {},
    service: documentService,
    initialize: async () => {
      if (get().startupPhase === "ready") {
        return;
      }
      if (get().startupPhase === "recovery") {
        return;
      }
      if (initializeInFlight) {
        await initializeInFlight;
        return;
      }
      initializeInFlight = (async () => {
        documentService.beginStartup();
        set(syncStartupFields());
        const needsGate = await documentService.probeRecoveryStartup();
        set({
          ...syncStartupFields(),
          collection: documentService.getCollection(),
          recent: documentService.getRecent(),
        });
        if (needsGate) {
          return;
        }
        await documentService.completeRecoveryStartup();
        set({
          ...syncStartupFields(),
          collection: documentService.getCollection(),
          recent: documentService.getRecent(),
        });
      })();
      try {
        await initializeInFlight;
      } finally {
        initializeInFlight = null;
      }
    },
    completeRecoveryStartup: async () => {
      if (get().startupPhase !== "recovery") {
        return;
      }
      if (documentService.getPendingRecoverySnapshots().length > 0) {
        return;
      }
      await documentService.completeRecoveryStartup();
      set({
        ...syncStartupFields(),
        collection: documentService.getCollection(),
        recent: documentService.getRecent(),
      });
    },
    restoreFromRecoverySnapshot: async (snapshotId) => {
      const ok = await documentService.restoreFromRecoverySnapshot(snapshotId);
      set({
        ...syncStartupFields(),
        collection: documentService.getCollection(),
        recent: documentService.getRecent(),
      });
      return ok;
    },
    saveAsFromRecoverySnapshot: async (snapshotId) => {
      const ok = await documentService.saveAsFromRecoverySnapshot(snapshotId);
      set({
        ...syncStartupFields(),
        collection: documentService.getCollection(),
        recent: documentService.getRecent(),
      });
      return ok;
    },
    discardRecoverySnapshot: async (snapshotId) => {
      const ok = await documentService.discardRecoverySnapshot(snapshotId);
      set({
        ...syncStartupFields(),
        collection: documentService.getCollection(),
        recent: documentService.getRecent(),
      });
      return ok;
    },
    createUntitled: () => {
      documentService.createUntitled();
    },
    focusDocument: (documentId) => {
      documentService.focusDocument(documentId);
    },
    reorderTabs: (fromIndex, toIndex) => {
      documentService.reorderTabs(fromIndex, toIndex);
    },
    applyChange: (documentId, text) => {
      documentService.applyChange(documentId, text);
    },
    applyMergedResolution: (documentId, mergedText) => {
      return documentService.applyMergedResolution(documentId, mergedText);
    },
    resolveConflictKeepLocal: (documentId) => {
      return documentService.resolveConflictKeepLocal(documentId);
    },
    resolveConflictAcceptDisk: (documentId) => {
      return documentService.resolveConflictAcceptDisk(documentId);
    },
    resolveConflictSaveElsewhere: (documentId) => {
      return documentService.resolveConflictSaveElsewhere(documentId);
    },
    openDialog: async () => {
      try {
        await documentService.openDialog();
      } catch (error) {
        notifyInvokeError(error, (key) =>
          String(i18n.t(key as "errors.fileOperationFailed")),
        );
      }
    },
    openPath: async (path) => {
      try {
        await documentService.openPath(path);
      } catch (error) {
        notifyInvokeError(error, (key) =>
          String(i18n.t(key as "errors.fileOperationFailed")),
        );
      }
    },
    openDroppedPaths: async (paths) => {
      await documentService.openDroppedPaths(paths);
    },
    openFromBrowserFiles: async (files) => {
      try {
        await documentService.openFromBrowserFiles(files);
      } catch (error) {
        notifyInvokeError(error, (key) =>
          String(i18n.t(key as "errors.fileOperationFailed")),
        );
      }
    },
    saveActive: async () => {
      const active = documentService.getActiveDocument();
      if (active) {
        await documentService.saveDocument(active.id);
      }
    },
    saveDocument: async (documentId) => {
      await documentService.saveDocument(documentId);
    },
    saveDocumentAs: async (documentId) => {
      await documentService.saveDocumentAs(documentId);
    },
    saveAll: async () => {
      await documentService.saveAll();
    },
    closeDocument: (documentId) => {
      documentService.closeDocument(documentId);
    },
    setPaneVisibility: (documentId, visibility) => {
      documentService.setPaneVisibility(documentId, visibility);
    },
    toggleEditorPane: (documentId) => {
      documentService.toggleEditorPane(documentId);
    },
    togglePreviewPane: (documentId) => {
      documentService.togglePreviewPane(documentId);
    },
    openRecent: async (path) => {
      await documentService.openRecent(path);
    },
    acceptExternalReload: (documentId) => {
      return documentService.acceptExternalReload(documentId);
    },
    dismissExternalReload: (documentId) => {
      documentService.dismissExternalReload(documentId);
    },
    setDocumentLayout: (documentId, layout) => {
      documentService.setDocumentLayout(documentId, layout);
    },
  };
});

export { closeCoordinator, documentService };
