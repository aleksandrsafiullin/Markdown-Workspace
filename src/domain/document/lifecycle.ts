import {
  EXTERNAL_CHANGE_NONE,
  transitionExternalChange,
  type ExternalChangeEvent,
} from "../conflict/external-change";
import {
  clampPaneVisibility,
  DEFAULT_PANE_VISIBILITY,
  paneVisibilityFromViewMode,
  toggleEditorVisibility,
  togglePreviewVisibility,
  type PaneVisibility,
} from "./pane-visibility";
import type {
  DocumentSession,
  DocumentId,
  DocumentLocation,
  DiskFingerprint,
  SupportedEncoding,
  LineEnding,
  ViewMode,
} from "./types";

function applyPaneVisibility(
  session: DocumentSession,
  visibility: PaneVisibility,
): DocumentSession {
  const clamped = clampPaneVisibility(visibility);
  return {
    ...session,
    editorVisible: clamped.editorVisible,
    previewVisible: clamped.previewVisible,
  };
}

export type DocumentLifecycleEvent =
  | {
      readonly kind: "create_untitled";
      readonly id: DocumentId;
      readonly displayName: string;
    }
  | {
      readonly kind: "open_from_disk";
      readonly id: DocumentId;
      readonly displayName: string;
      readonly canonicalPath: string;
      readonly displayPath: string;
      readonly text: string;
      readonly encoding: SupportedEncoding;
      readonly lineEnding: LineEnding;
      readonly hadFinalNewline: boolean;
      readonly fingerprint: DiskFingerprint;
    }
  /** Browser / memory open: named clean buffer, no filesystem location. */
  | {
      readonly kind: "open_from_memory";
      readonly id: DocumentId;
      readonly displayName: string;
      readonly text: string;
      readonly encoding: SupportedEncoding;
      readonly lineEnding: LineEnding;
      readonly hadFinalNewline: boolean;
    }
  | {
      readonly kind: "restore_from_recovery";
      readonly id: DocumentId;
      readonly displayName: string;
      readonly text: string;
      readonly encoding: SupportedEncoding;
      readonly lineEnding: LineEnding;
      readonly hadFinalNewline: boolean;
      readonly location: DocumentLocation | null;
      readonly diskFingerprint: DiskFingerprint | null;
      readonly baseText: string;
      readonly revision: number;
    }
  | { readonly kind: "apply_change"; readonly text: string }
  | {
      readonly kind: "mark_saved";
      readonly text: string;
      readonly fingerprint: DiskFingerprint;
      readonly savedAtMs: number;
    }
  | {
      readonly kind: "set_pane_visibility";
      readonly editorVisible: boolean;
      readonly previewVisible: boolean;
    }
  | { readonly kind: "toggle_editor_pane" }
  | { readonly kind: "toggle_preview_pane" }
  /** Legacy triad → pane visibility (session restore / tests only). */
  | { readonly kind: "set_view_mode"; readonly viewMode: ViewMode }
  | { readonly kind: "set_read_only"; readonly isReadOnly: boolean }
  | {
      readonly kind: "accept_external_reload";
      readonly text: string;
      readonly encoding: SupportedEncoding;
      readonly lineEnding: LineEnding;
      readonly hadFinalNewline: boolean;
      readonly fingerprint: DiskFingerprint;
    }
  | { readonly kind: "dismiss_external_reload" }
  | { readonly kind: "apply_external_change"; readonly event: ExternalChangeEvent }
  | {
      readonly kind: "mark_externally_deleted";
      readonly lastKnownPath: string;
    }
  | {
      readonly kind: "accept_external_move";
      readonly canonicalPath: string;
      readonly displayPath: string;
      readonly fingerprint: DiskFingerprint | null;
    }
  | { readonly kind: "resolve_conflict_merge"; readonly mergedText: string }
  | {
      readonly kind: "resolve_conflict_keep_local";
      readonly text: string;
      readonly fingerprint: DiskFingerprint;
      readonly hadFinalNewline: boolean;
      readonly savedAtMs: number;
    }
  | { readonly kind: "resolve_conflict_accept_disk" };

export function createUntitledDocument(
  id: DocumentId,
  displayName = "Untitled",
): DocumentSession {
  return {
    id,
    location: null,
    displayName,
    text: "",
    baseText: "",
    diskFingerprint: null,
    encoding: "utf-8",
    lineEnding: "lf",
    hadFinalNewline: true,
    isDirty: false,
    isReadOnly: false,
    ...DEFAULT_PANE_VISIBILITY,
    externalChange: EXTERNAL_CHANGE_NONE,
    recoveryRevision: 0,
    lastExplicitSaveAtMs: null,
  };
}

export function reduceDocumentSession(
  session: DocumentSession,
  event: DocumentLifecycleEvent,
): DocumentSession {
  switch (event.kind) {
    case "create_untitled":
      return createUntitledDocument(event.id, event.displayName);
    case "open_from_disk":
      return {
        ...session,
        id: event.id,
        displayName: event.displayName,
        location: {
          canonicalPath: event.canonicalPath,
          displayPath: event.displayPath,
        },
        text: event.text,
        baseText: event.text,
        diskFingerprint: event.fingerprint,
        encoding: event.encoding,
        lineEnding: event.lineEnding,
        hadFinalNewline: event.hadFinalNewline,
        isDirty: false,
        isReadOnly: false,
        externalChange: EXTERNAL_CHANGE_NONE,
        lastExplicitSaveAtMs: null,
      };
    case "open_from_memory":
      return {
        ...session,
        id: event.id,
        displayName: event.displayName,
        location: null,
        text: event.text,
        baseText: event.text,
        diskFingerprint: null,
        encoding: event.encoding,
        lineEnding: event.lineEnding,
        hadFinalNewline: event.hadFinalNewline,
        isDirty: false,
        isReadOnly: false,
        ...DEFAULT_PANE_VISIBILITY,
        externalChange: EXTERNAL_CHANGE_NONE,
        recoveryRevision: 0,
        lastExplicitSaveAtMs: null,
      };
    case "restore_from_recovery": {
      const isDirty = event.text !== event.baseText;
      return {
        ...session,
        id: event.id,
        displayName: event.displayName,
        location: event.location,
        text: event.text,
        baseText: event.baseText,
        diskFingerprint: event.diskFingerprint,
        encoding: event.encoding,
        lineEnding: event.lineEnding,
        hadFinalNewline: event.hadFinalNewline,
        isDirty,
        isReadOnly: false,
        ...DEFAULT_PANE_VISIBILITY,
        externalChange: EXTERNAL_CHANGE_NONE,
        recoveryRevision: isDirty ? Math.max(1, event.revision) : 0,
        lastExplicitSaveAtMs: null,
      };
    }
    case "apply_change": {
      const isDirty = event.text !== session.baseText;
      return {
        ...session,
        text: event.text,
        isDirty,
        recoveryRevision: isDirty
          ? session.recoveryRevision + 1
          : session.recoveryRevision,
      };
    }
    case "mark_saved":
      return {
        ...session,
        text: event.text,
        baseText: event.text,
        diskFingerprint: event.fingerprint,
        isDirty: false,
        externalChange: EXTERNAL_CHANGE_NONE,
        lastExplicitSaveAtMs: event.savedAtMs,
      };
    case "set_pane_visibility":
      return applyPaneVisibility(session, {
        editorVisible: event.editorVisible,
        previewVisible: event.previewVisible,
      });
    case "toggle_editor_pane":
      return applyPaneVisibility(
        session,
        toggleEditorVisibility({
          editorVisible: session.editorVisible,
          previewVisible: session.previewVisible,
        }),
      );
    case "toggle_preview_pane":
      return applyPaneVisibility(
        session,
        togglePreviewVisibility({
          editorVisible: session.editorVisible,
          previewVisible: session.previewVisible,
        }),
      );
    case "set_view_mode":
      return applyPaneVisibility(session, paneVisibilityFromViewMode(event.viewMode));
    case "set_read_only":
      return { ...session, isReadOnly: event.isReadOnly };
    case "accept_external_reload": {
      // Never overwrite dirty/conflict buffers via this event (P6-03 invariant).
      if (session.isDirty || session.externalChange.kind === "conflict") {
        return session;
      }
      const cleared = transitionExternalChange(session.externalChange, {
        kind: "reload_accepted",
      });
      return {
        ...session,
        text: event.text,
        baseText: event.text,
        diskFingerprint: event.fingerprint,
        encoding: event.encoding,
        lineEnding: event.lineEnding,
        hadFinalNewline: event.hadFinalNewline,
        isDirty: false,
        externalChange: cleared,
      };
    }
    case "dismiss_external_reload":
      return {
        ...session,
        externalChange: EXTERNAL_CHANGE_NONE,
      };
    case "apply_external_change":
      return {
        ...session,
        externalChange: transitionExternalChange(session.externalChange, event.event),
      };
    case "mark_externally_deleted": {
      const deleted = transitionExternalChange(session.externalChange, {
        kind: "external_deleted",
        lastKnownPath: event.lastKnownPath,
      });
      return {
        ...session,
        isDirty: true,
        externalChange: deleted,
      };
    }
    case "accept_external_move": {
      if (!session.location) {
        return session;
      }
      return {
        ...session,
        displayName: event.displayPath,
        location: {
          ...session.location,
          canonicalPath: event.canonicalPath,
          displayPath: event.displayPath,
        },
        diskFingerprint: event.fingerprint ?? session.diskFingerprint,
        externalChange: EXTERNAL_CHANGE_NONE,
      };
    }
    case "resolve_conflict_merge": {
      if (session.externalChange.kind !== "conflict") {
        return session;
      }
      const conflictFingerprint = session.externalChange.diskFingerprint;
      const mergedText = event.mergedText;
      const isDirty = mergedText !== session.baseText;
      const hadFinalNewline = mergedText.length === 0 || mergedText.endsWith("\n");
      return {
        ...session,
        text: mergedText,
        hadFinalNewline,
        diskFingerprint: conflictFingerprint,
        isDirty,
        externalChange: transitionExternalChange(session.externalChange, {
          kind: "conflict_resolved_merge",
          mergedText,
        }),
        recoveryRevision: isDirty
          ? session.recoveryRevision + 1
          : session.recoveryRevision,
      };
    }
    case "resolve_conflict_keep_local": {
      if (session.externalChange.kind !== "conflict") {
        return session;
      }
      return {
        ...session,
        text: event.text,
        baseText: event.text,
        diskFingerprint: event.fingerprint,
        hadFinalNewline: event.hadFinalNewline,
        isDirty: false,
        lastExplicitSaveAtMs: event.savedAtMs,
        externalChange: transitionExternalChange(session.externalChange, {
          kind: "conflict_resolved_keep_local",
        }),
      };
    }
    case "resolve_conflict_accept_disk": {
      if (session.externalChange.kind !== "conflict") {
        return session;
      }
      const { diskText, diskFingerprint } = session.externalChange;
      const hadFinalNewline = diskText.length === 0 || diskText.endsWith("\n");
      return {
        ...session,
        text: diskText,
        baseText: diskText,
        diskFingerprint,
        hadFinalNewline,
        isDirty: false,
        externalChange: transitionExternalChange(session.externalChange, {
          kind: "conflict_resolved_accept_disk",
        }),
      };
    }
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

/**
 * Ordinary Save / Save As use this gate. Optional original-file autosave (P6-10) uses
 * `isAutosaveEligible` + `DocumentService.autosaveDocument` only — **never**
 * `saveDocument` / `saveDocumentAs` (untitled must not open dialogs; Missing must not recreate).
 */
export function isDocumentSaveBlocked(session: DocumentSession): boolean {
  return session.externalChange.kind === "conflict" || session.isReadOnly;
}

/** Strict eligibility for optional original-file autosave (P6-10). */
export function isAutosaveEligible(session: DocumentSession): boolean {
  return (
    session.isDirty &&
    session.location !== null &&
    !session.isReadOnly &&
    session.externalChange.kind === "none"
  );
}

export function isDocumentInConflict(session: DocumentSession): boolean {
  return session.externalChange.kind === "conflict";
}

export function isDocumentMissing(session: DocumentSession): boolean {
  return session.externalChange.kind === "deleted";
}

export type ConflictComparison = {
  readonly baseText: string;
  readonly localText: string;
  readonly diskText: string;
  readonly diskFingerprint: DiskFingerprint;
};

/** Read conflict comparison texts from the session SM payload (no separate store). */
export function getConflictComparison(
  session: DocumentSession,
): ConflictComparison | null {
  if (session.externalChange.kind !== "conflict") {
    return null;
  }
  const { baseText, localText, diskText, diskFingerprint } = session.externalChange;
  return { baseText, localText, diskText, diskFingerprint };
}
