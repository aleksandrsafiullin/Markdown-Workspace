import { documentService } from "../documents/document-store";
import { dispatchOutlineNavigate } from "../shell/outline-navigation";
import {
  findDocumentById,
  findDocumentByPath,
} from "../../domain/document/document-collection";
import { NavigationHistoryService } from "./navigation-history-service";

/**
 * Module singleton — mirror `documentService` / `document-store.ts`.
 * Features import this and call `navigateTo` only (no `recordNavigation`).
 */
export const navigationHistoryService = new NavigationHistoryService({
  openPath: async (path) => {
    const session = await documentService.openPath(path);
    return session ? { id: session.id } : null;
  },
  focusDocument: (documentId) => {
    documentService.focusDocument(documentId);
  },
  dispatchOutlineNavigate,
  getDocumentText: (documentId) => {
    const doc = findDocumentById(documentService.getCollection(), documentId);
    return doc?.text ?? null;
  },
  findOpenDocumentId: (path) => {
    return findDocumentByPath(documentService.getCollection(), path)?.id;
  },
  hasOpenDocument: (documentId) => {
    return findDocumentById(documentService.getCollection(), documentId) != null;
  },
});
