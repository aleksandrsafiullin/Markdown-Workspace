import type { DocumentId, DocumentSession } from "./types";

export interface DocumentLayoutState {
  readonly scrollTop: number;
  readonly scrollLeft: number;
  readonly selectionAnchor: number;
  readonly selectionHead: number;
  /** 1-based top visible editor line for external-reload restore. */
  readonly topVisibleLine: number;
  /** 1-based column; defaults to 1 when omitted. */
  readonly topVisibleColumn?: number;
  /** Bumped on external accept to trigger one-shot CodeMirror restore. */
  readonly restoreToken?: number;
}

export const DEFAULT_DOCUMENT_LAYOUT: DocumentLayoutState = {
  scrollTop: 0,
  scrollLeft: 0,
  selectionAnchor: 0,
  selectionHead: 0,
  topVisibleLine: 1,
  topVisibleColumn: 1,
};

export interface DocumentCollection {
  readonly documents: readonly DocumentSession[];
  readonly tabOrder: readonly DocumentId[];
  readonly activeDocumentId: DocumentId | null;
  readonly closedStack: readonly DocumentId[];
  readonly layouts: Readonly<Record<DocumentId, DocumentLayoutState>>;
}

export const EMPTY_DOCUMENT_COLLECTION: DocumentCollection = {
  documents: [],
  tabOrder: [],
  activeDocumentId: null,
  closedStack: [],
  layouts: {},
};

export function findDocumentById(
  collection: DocumentCollection,
  id: DocumentId,
): DocumentSession | undefined {
  return collection.documents.find((doc) => doc.id === id);
}

export function findDocumentByPath(
  collection: DocumentCollection,
  canonicalPath: string,
): DocumentSession | undefined {
  return collection.documents.find(
    (doc) => doc.location?.canonicalPath === canonicalPath,
  );
}

export function getActiveDocument(
  collection: DocumentCollection,
): DocumentSession | null {
  if (!collection.activeDocumentId) {
    return null;
  }
  return findDocumentById(collection, collection.activeDocumentId) ?? null;
}

export function upsertDocument(
  collection: DocumentCollection,
  session: DocumentSession,
  options: { readonly activate?: boolean } = {},
): DocumentCollection {
  const existingIndex = collection.documents.findIndex((doc) => doc.id === session.id);
  const documents =
    existingIndex >= 0
      ? collection.documents.map((doc, index) =>
          index === existingIndex ? session : doc,
        )
      : [...collection.documents, session];

  const tabOrder = collection.tabOrder.includes(session.id)
    ? collection.tabOrder
    : [...collection.tabOrder, session.id];

  return {
    ...collection,
    documents,
    tabOrder,
    activeDocumentId:
      options.activate === false
        ? collection.activeDocumentId
        : (options.activate ?? true)
          ? session.id
          : collection.activeDocumentId,
    closedStack: collection.closedStack.filter((id) => id !== session.id),
  };
}

export function focusDocument(
  collection: DocumentCollection,
  documentId: DocumentId,
): DocumentCollection {
  if (!findDocumentById(collection, documentId)) {
    return collection;
  }
  return { ...collection, activeDocumentId: documentId };
}

export function reorderTabs(
  collection: DocumentCollection,
  fromIndex: number,
  toIndex: number,
): DocumentCollection {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= collection.tabOrder.length ||
    toIndex >= collection.tabOrder.length ||
    fromIndex === toIndex
  ) {
    return collection;
  }
  const tabOrder = [...collection.tabOrder];
  const [moved] = tabOrder.splice(fromIndex, 1);
  if (!moved) {
    return collection;
  }
  tabOrder.splice(toIndex, 0, moved);
  return { ...collection, tabOrder };
}

export function removeDocument(
  collection: DocumentCollection,
  documentId: DocumentId,
): DocumentCollection {
  const documents = collection.documents.filter((doc) => doc.id !== documentId);
  const tabOrder = collection.tabOrder.filter((id) => id !== documentId);
  const { [documentId]: _removed, ...layouts } = collection.layouts;

  let activeDocumentId = collection.activeDocumentId;
  if (activeDocumentId === documentId) {
    const closedIndex = collection.tabOrder.indexOf(documentId);
    const nextId =
      tabOrder[closedIndex] ?? tabOrder[closedIndex - 1] ?? tabOrder[0] ?? null;
    activeDocumentId = nextId;
  }

  return {
    documents,
    tabOrder,
    activeDocumentId,
    closedStack: [documentId, ...collection.closedStack].slice(0, 20),
    layouts,
  };
}

export function updateDocument(
  collection: DocumentCollection,
  documentId: DocumentId,
  updater: (session: DocumentSession) => DocumentSession,
): DocumentCollection {
  const existing = findDocumentById(collection, documentId);
  if (!existing) {
    return collection;
  }
  return upsertDocument(collection, updater(existing), { activate: false });
}

export function setDocumentLayout(
  collection: DocumentCollection,
  documentId: DocumentId,
  layout: DocumentLayoutState,
): DocumentCollection {
  return {
    ...collection,
    layouts: { ...collection.layouts, [documentId]: layout },
  };
}
