import type { DocumentId } from "../../domain/document/types";

/**
 * After close/quit "Review conflict": activate the prompted document so
 * ConflictPanel mounts, then request panel focus.
 */
export async function completeConflictReview(options: {
  readonly documentId: DocumentId;
  readonly resolveReview: () => Promise<unknown>;
  readonly focusDocument: (documentId: DocumentId) => void;
  readonly requestFocus: () => void;
}): Promise<void> {
  await options.resolveReview();
  options.focusDocument(options.documentId);
  options.requestFocus();
}
