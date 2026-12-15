import { isDocumentInConflict } from "./lifecycle";
import type { DocumentSession } from "./types";
import { pathAffectsDocument } from "../workspace/file-operations";

export function sessionsBlockingFileOperation(
  sessions: readonly DocumentSession[],
  operationPath: string,
  mode: "exact" | "tree",
): DocumentSession[] {
  return sessions.filter((session) => {
    if (!session.location) {
      return false;
    }
    const docPath = session.location.canonicalPath;
    const affected =
      mode === "tree"
        ? pathAffectsDocument(docPath, operationPath)
        : docPath === operationPath;
    return affected && (session.isDirty || isDocumentInConflict(session));
  });
}

export function sessionsAffectedByTrash(
  sessions: readonly DocumentSession[],
  operationPath: string,
): DocumentSession[] {
  return sessions.filter(
    (session) =>
      session.location &&
      pathAffectsDocument(session.location.canonicalPath, operationPath),
  );
}
