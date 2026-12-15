import type { DocumentSession } from "./types";
import { isDocumentInConflict } from "./lifecycle";

export type CloseDecision =
  | { readonly kind: "allow" }
  | { readonly kind: "prompt_unsaved"; readonly documentId: string }
  | { readonly kind: "prompt_conflict"; readonly documentId: string }
  | { readonly kind: "blocked_read_only"; readonly documentId: string };

export type CloseIntent = "close_tab" | "quit_app" | "replace_workspace";

export function decideCloseDocument(
  session: DocumentSession,
  intent: CloseIntent = "close_tab",
): CloseDecision {
  if (session.isDirty && !isDocumentInConflict(session)) {
    return { kind: "prompt_unsaved", documentId: session.id };
  }

  if (isDocumentInConflict(session)) {
    return { kind: "prompt_conflict", documentId: session.id };
  }

  if (session.isReadOnly && intent === "replace_workspace") {
    return { kind: "blocked_read_only", documentId: session.id };
  }

  return { kind: "allow" };
}

export function decideCloseAll(
  sessions: readonly DocumentSession[],
  intent: CloseIntent = "close_tab",
): CloseDecision {
  const unsaved = sessions.find(
    (session) => session.isDirty && !isDocumentInConflict(session),
  );
  if (unsaved) {
    return { kind: "prompt_unsaved", documentId: unsaved.id };
  }

  const conflicted = sessions.find((session) => isDocumentInConflict(session));
  if (conflicted) {
    return { kind: "prompt_conflict", documentId: conflicted.id };
  }

  const blocked = sessions.find(
    (session) => session.isReadOnly && intent === "replace_workspace",
  );
  if (blocked) {
    return { kind: "blocked_read_only", documentId: blocked.id };
  }

  return { kind: "allow" };
}
