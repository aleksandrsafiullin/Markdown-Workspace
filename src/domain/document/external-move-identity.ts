import type { DiskFingerprint } from "./types";
import type { DocumentCollection } from "./document-collection";
import { findDocumentByPath } from "./document-collection";

export type ExternalMoveIdentityInput = {
  readonly previousPath: string;
  readonly candidatePath: string;
  /** Canonical authorized candidate path from FE PathAuth; null if rejected. */
  readonly authorizedCandidatePath: string | null;
  readonly destIsDirectory: boolean;
  readonly destFingerprint: DiskFingerprint | null;
  readonly sessionFingerprint: DiskFingerprint | null;
  readonly collection: DocumentCollection;
};

export type ExternalMoveIdentityResult =
  | { readonly safe: true; readonly canonicalCandidate: string }
  | { readonly safe: false; readonly reason: ExternalMoveRejectReason };

export type ExternalMoveRejectReason =
  | "missing_paths"
  | "unauthorized_candidate"
  | "destination_directory"
  | "path_collision"
  | "file_id_mismatch";

/**
 * FE defense-in-depth gates for auto-retarget (P6-07 D4.1).
 * Does not guess identity from content-hash across unpaired paths.
 */
export function evaluateExternalMoveIdentity(
  input: ExternalMoveIdentityInput,
): ExternalMoveIdentityResult {
  const previous = input.previousPath.trim();
  const candidate = input.candidatePath.trim();
  if (!previous || !candidate) {
    return { safe: false, reason: "missing_paths" };
  }

  if (!input.authorizedCandidatePath) {
    return { safe: false, reason: "unauthorized_candidate" };
  }

  if (input.destIsDirectory) {
    return { safe: false, reason: "destination_directory" };
  }

  const collision = findDocumentByPath(input.collection, input.authorizedCandidatePath);
  if (collision && collision.location?.canonicalPath !== previous) {
    return { safe: false, reason: "path_collision" };
  }

  const sessionFileId = input.sessionFingerprint?.fileId;
  const destFileId = input.destFingerprint?.fileId;
  if (
    typeof sessionFileId === "string" &&
    sessionFileId.length > 0 &&
    typeof destFileId === "string" &&
    destFileId.length > 0 &&
    sessionFileId !== destFileId
  ) {
    return { safe: false, reason: "file_id_mismatch" };
  }

  return { safe: true, canonicalCandidate: input.authorizedCandidatePath };
}
