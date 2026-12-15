import { describe, expect, it } from "vitest";
import {
  EMPTY_DOCUMENT_COLLECTION,
  findDocumentByPath,
  focusDocument,
  removeDocument,
  upsertDocument,
} from "./document-collection";
import { createUntitledDocument } from "./lifecycle";

describe("document collection", () => {
  it("deduplicates focus by path", () => {
    const doc = createUntitledDocument("doc-1", "readme.md");
    const withPath = {
      ...doc,
      location: {
        canonicalPath: "/tmp/readme.md",
        displayPath: "readme.md",
      },
    };
    let collection = upsertDocument(EMPTY_DOCUMENT_COLLECTION, withPath);
    expect(findDocumentByPath(collection, "/tmp/readme.md")?.id).toBe("doc-1");
    collection = focusDocument(collection, "doc-1");
    expect(collection.activeDocumentId).toBe("doc-1");
  });

  it("removes documents and selects neighbor tab", () => {
    const first = createUntitledDocument("doc-1", "one.md");
    const second = createUntitledDocument("doc-2", "two.md");
    let collection = upsertDocument(EMPTY_DOCUMENT_COLLECTION, first);
    collection = upsertDocument(collection, second);
    collection = removeDocument(collection, "doc-1");
    expect(collection.documents).toHaveLength(1);
    expect(collection.activeDocumentId).toBe("doc-2");
  });
});
