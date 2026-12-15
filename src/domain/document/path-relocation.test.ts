import { describe, expect, it } from "vitest";
import { applyFileOperationToDocuments } from "./path-relocation";
import { upsertDocument, EMPTY_DOCUMENT_COLLECTION } from "./document-collection";
import { createUntitledDocument } from "./lifecycle";
import type { DocumentSession } from "./types";

function sessionWithPath(id: string, path: string): DocumentSession {
  const base = createUntitledDocument(id);
  return {
    ...base,
    displayName: path.split("/").pop() ?? path,
    location: {
      canonicalPath: path,
      displayPath: path.split("/").pop() ?? path,
    },
  };
}

describe("applyFileOperationToDocuments", () => {
  it("updates tab path after file rename", () => {
    let collection = EMPTY_DOCUMENT_COLLECTION;
    collection = upsertDocument(collection, sessionWithPath("a", "/workspace/old.md"));

    const next = applyFileOperationToDocuments(collection, "/workspace/old.md", {
      canonicalPath: "/workspace/new.md",
      displayPath: "new.md",
      previousPath: "/workspace/old.md",
      parentPath: "/workspace",
      isDir: false,
    });

    expect(next.documents[0]?.location?.canonicalPath).toBe("/workspace/new.md");
    expect(next.documents[0]?.displayName).toBe("new.md");
  });

  it.each([
    ["C:\\notes", "C:\\archive", "\\nested\\note.md"],
    ["\\\\server\\share\\notes", "\\\\server\\share\\archive", "\\nested\\note.md"],
    ["\\\\?\\C:\\notes", "\\\\?\\C:\\archive", "\\nested\\note.md"],
    ["/notes", "/archive", "/literal\\note.md"],
  ])("keeps the original child suffix when relocating %s", (prev, next, suffix) => {
    const collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWithPath("doc", prev + suffix),
    );
    const moved = applyFileOperationToDocuments(collection, prev, {
      canonicalPath: next,
      displayPath: "archive",
      parentPath: "",
      isDir: true,
    });
    expect(moved.documents[0]?.location?.canonicalPath).toBe(next + suffix);
    expect(moved.documents[0]?.displayName).toBe(
      prev.startsWith("/") ? "literal\\note.md" : "note.md",
    );
  });
  it("updates nested paths after folder rename", () => {
    let collection = EMPTY_DOCUMENT_COLLECTION;
    collection = upsertDocument(
      collection,
      sessionWithPath("a", "/workspace/docs/note.md"),
    );

    const next = applyFileOperationToDocuments(collection, "/workspace/docs", {
      canonicalPath: "/workspace/archive",
      displayPath: "archive",
      previousPath: "/workspace/docs",
      parentPath: "/workspace",
      isDir: true,
    });

    expect(next.documents[0]?.location?.canonicalPath).toBe(
      "/workspace/archive/note.md",
    );
  });
});
