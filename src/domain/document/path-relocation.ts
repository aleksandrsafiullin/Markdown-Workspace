import type { DocumentCollection } from "./document-collection";
import { updateDocument } from "./document-collection";
import type { DocumentSession } from "./types";
import {
  comparablePath,
  pathAffectsDocument,
  uniquePathSuffix,
  type FileOperationResult,
} from "../workspace/file-operations";

function fileNameFromPath(path: string): string {
  const normalized = comparablePath(path);
  const parts = normalized.split("/");
  return parts[parts.length - 1] || path;
}

function relocateSessionPath(
  session: DocumentSession,
  previousPath: string,
  result: FileOperationResult,
): DocumentSession {
  if (!session.location) {
    return session;
  }

  const currentPath = session.location.canonicalPath;
  if (result.isDir) {
    if (!pathAffectsDocument(currentPath, previousPath)) {
      return session;
    }
    const suffix = uniquePathSuffix(currentPath, previousPath);
    const newCanonical = `${result.canonicalPath}${suffix}`;
    const newDisplay = fileNameFromPath(newCanonical);
    return {
      ...session,
      displayName: suffix === "" && result.isDir ? session.displayName : newDisplay,
      location: {
        ...session.location,
        canonicalPath: newCanonical,
        displayPath: newDisplay,
      },
    };
  }

  if (currentPath !== previousPath) {
    return session;
  }

  return {
    ...session,
    displayName: result.displayPath,
    location: {
      ...session.location,
      canonicalPath: result.canonicalPath,
      displayPath: result.displayPath,
    },
  };
}

export function applyFileOperationToDocuments(
  collection: DocumentCollection,
  previousPath: string,
  result: FileOperationResult,
): DocumentCollection {
  let next = collection;
  for (const session of collection.documents) {
    const relocated = relocateSessionPath(session, previousPath, result);
    if (relocated !== session) {
      next = updateDocument(next, session.id, () => relocated);
    }
  }
  return next;
}
