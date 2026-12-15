import type { DiskFingerprint } from "../document/types";

export type ExternalChangeState =
  | { readonly kind: "none" }
  | { readonly kind: "reloading"; readonly detectedFingerprint: DiskFingerprint }
  | {
      readonly kind: "conflict";
      readonly baseText: string;
      readonly localText: string;
      readonly diskText: string;
      readonly diskFingerprint: DiskFingerprint;
    }
  | { readonly kind: "deleted"; readonly lastKnownPath: string }
  | {
      readonly kind: "moved";
      readonly previousPath: string;
      readonly candidatePath: string;
    };

export type ExternalChangeEvent =
  | { readonly kind: "external_modified"; readonly fingerprint: DiskFingerprint }
  | {
      readonly kind: "conflict_detected";
      readonly baseText: string;
      readonly localText: string;
      readonly diskText: string;
      readonly diskFingerprint: DiskFingerprint;
    }
  | { readonly kind: "external_deleted"; readonly lastKnownPath: string }
  | {
      readonly kind: "external_moved";
      readonly previousPath: string;
      readonly candidatePath: string;
    }
  | { readonly kind: "reload_accepted" }
  | { readonly kind: "reload_failed" }
  | { readonly kind: "reload_aborted" }
  | { readonly kind: "conflict_resolved_keep_local" }
  | { readonly kind: "conflict_resolved_accept_disk" }
  | { readonly kind: "conflict_resolved_merge"; readonly mergedText: string };

export const EXTERNAL_CHANGE_NONE: ExternalChangeState = { kind: "none" };

export function transitionExternalChange(
  current: ExternalChangeState,
  event: ExternalChangeEvent,
): ExternalChangeState {
  switch (current.kind) {
    case "none":
      return transitionFromNone(event);
    case "reloading":
      return transitionFromReloading(current, event);
    case "conflict":
      return transitionFromConflict(current, event);
    case "deleted":
      return transitionFromDeleted(current, event);
    case "moved":
      return transitionFromMoved(current, event);
    default: {
      const _exhaustive: never = current;
      return _exhaustive;
    }
  }
}

function transitionFromNone(event: ExternalChangeEvent): ExternalChangeState {
  switch (event.kind) {
    case "external_modified":
      return { kind: "reloading", detectedFingerprint: event.fingerprint };
    case "conflict_detected":
      return {
        kind: "conflict",
        baseText: event.baseText,
        localText: event.localText,
        diskText: event.diskText,
        diskFingerprint: event.diskFingerprint,
      };
    case "external_deleted":
      return { kind: "deleted", lastKnownPath: event.lastKnownPath };
    case "external_moved":
      return {
        kind: "moved",
        previousPath: event.previousPath,
        candidatePath: event.candidatePath,
      };
    case "reload_accepted":
    case "reload_failed":
    case "reload_aborted":
    case "conflict_resolved_keep_local":
    case "conflict_resolved_accept_disk":
    case "conflict_resolved_merge":
      return EXTERNAL_CHANGE_NONE;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

function transitionFromReloading(
  current: Extract<ExternalChangeState, { kind: "reloading" }>,
  event: ExternalChangeEvent,
): ExternalChangeState {
  switch (event.kind) {
    case "reload_accepted":
    case "reload_aborted":
      return EXTERNAL_CHANGE_NONE;
    case "reload_failed":
      return current;
    case "conflict_detected":
      return {
        kind: "conflict",
        baseText: event.baseText,
        localText: event.localText,
        diskText: event.diskText,
        diskFingerprint: event.diskFingerprint,
      };
    case "external_modified":
      return { kind: "reloading", detectedFingerprint: event.fingerprint };
    case "external_deleted":
      return { kind: "deleted", lastKnownPath: event.lastKnownPath };
    case "external_moved":
      return {
        kind: "moved",
        previousPath: event.previousPath,
        candidatePath: event.candidatePath,
      };
    case "conflict_resolved_keep_local":
    case "conflict_resolved_accept_disk":
    case "conflict_resolved_merge":
      return EXTERNAL_CHANGE_NONE;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

function transitionFromConflict(
  current: Extract<ExternalChangeState, { kind: "conflict" }>,
  event: ExternalChangeEvent,
): ExternalChangeState {
  switch (event.kind) {
    case "conflict_resolved_keep_local":
    case "conflict_resolved_accept_disk":
    case "conflict_resolved_merge":
      return EXTERNAL_CHANGE_NONE;
    case "conflict_detected":
      return {
        ...current,
        diskText: event.diskText,
        diskFingerprint: event.diskFingerprint,
      };
    case "external_modified":
      // Deprecated for dirty refresh in P6-03 — fingerprint-only; prefer conflict_detected.
      return {
        ...current,
        diskFingerprint: event.fingerprint,
      };
    case "external_deleted":
      return { kind: "deleted", lastKnownPath: event.lastKnownPath };
    case "external_moved":
      return {
        kind: "moved",
        previousPath: event.previousPath,
        candidatePath: event.candidatePath,
      };
    case "reload_accepted":
    case "reload_failed":
    case "reload_aborted":
      return current;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

function transitionFromDeleted(
  current: Extract<ExternalChangeState, { kind: "deleted" }>,
  event: ExternalChangeEvent,
): ExternalChangeState {
  switch (event.kind) {
    case "conflict_resolved_keep_local":
    case "conflict_resolved_accept_disk":
    case "conflict_resolved_merge":
    case "reload_accepted":
      return EXTERNAL_CHANGE_NONE;
    case "conflict_detected":
      return {
        kind: "conflict",
        baseText: event.baseText,
        localText: event.localText,
        diskText: event.diskText,
        diskFingerprint: event.diskFingerprint,
      };
    case "external_moved":
      return {
        kind: "moved",
        previousPath: event.previousPath,
        candidatePath: event.candidatePath,
      };
    case "external_deleted":
      return { kind: "deleted", lastKnownPath: event.lastKnownPath };
    case "external_modified":
    case "reload_failed":
    case "reload_aborted":
      return current;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

function transitionFromMoved(
  current: Extract<ExternalChangeState, { kind: "moved" }>,
  event: ExternalChangeEvent,
): ExternalChangeState {
  switch (event.kind) {
    case "conflict_resolved_keep_local":
    case "conflict_resolved_accept_disk":
    case "conflict_resolved_merge":
    case "reload_accepted":
      return EXTERNAL_CHANGE_NONE;
    case "external_deleted":
      return { kind: "deleted", lastKnownPath: event.lastKnownPath };
    case "external_moved":
      return {
        kind: "moved",
        previousPath: event.previousPath,
        candidatePath: event.candidatePath,
      };
    case "conflict_detected":
      return {
        kind: "conflict",
        baseText: event.baseText,
        localText: event.localText,
        diskText: event.diskText,
        diskFingerprint: event.diskFingerprint,
      };
    case "external_modified":
    case "reload_failed":
    case "reload_aborted":
      return current;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}
