import { describe, expect, it } from "vitest";
import { evaluateExternalMoveIdentity } from "./external-move-identity";
import { EMPTY_DOCUMENT_COLLECTION, upsertDocument } from "./document-collection";
import { createUntitledDocument, reduceDocumentSession } from "./lifecycle";
import type { DiskFingerprint } from "./types";

const fp = (overrides: Partial<DiskFingerprint> = {}): DiskFingerprint => ({
  byteLength: 4,
  modifiedAtMs: 1,
  contentHash: "h",
  ...overrides,
});

function openDoc(path: string, fileId?: string) {
  let session = createUntitledDocument("d1");
  session = reduceDocumentSession(session, {
    kind: "open_from_disk",
    id: "d1",
    displayName: "a.md",
    canonicalPath: path,
    displayPath: "a.md",
    text: "hi",
    encoding: "utf-8",
    lineEnding: "lf",
    hadFinalNewline: true,
    fingerprint: fp(fileId ? { fileId } : {}),
  });
  return upsertDocument(EMPTY_DOCUMENT_COLLECTION, session);
}

describe("evaluateExternalMoveIdentity", () => {
  it("accepts authorized paired rename", () => {
    const collection = openDoc("/root/a.md");
    const result = evaluateExternalMoveIdentity({
      previousPath: "/root/a.md",
      candidatePath: "/root/b.md",
      authorizedCandidatePath: "/root/b.md",
      destIsDirectory: false,
      destFingerprint: fp(),
      sessionFingerprint: fp(),
      collection,
    });
    expect(result).toEqual({ safe: true, canonicalCandidate: "/root/b.md" });
  });

  it("rejects unauthorized candidate", () => {
    const collection = openDoc("/root/a.md");
    const result = evaluateExternalMoveIdentity({
      previousPath: "/root/a.md",
      candidatePath: "/evil/b.md",
      authorizedCandidatePath: null,
      destIsDirectory: false,
      destFingerprint: null,
      sessionFingerprint: fp(),
      collection,
    });
    expect(result).toEqual({ safe: false, reason: "unauthorized_candidate" });
  });

  it("rejects destination directory", () => {
    const collection = openDoc("/root/a.md");
    expect(
      evaluateExternalMoveIdentity({
        previousPath: "/root/a.md",
        candidatePath: "/root/b",
        authorizedCandidatePath: "/root/b",
        destIsDirectory: true,
        destFingerprint: null,
        sessionFingerprint: fp(),
        collection,
      }).safe,
    ).toBe(false);
  });

  it("rejects path collision with another open tab", () => {
    let collection = openDoc("/root/a.md");
    let other = createUntitledDocument("d2");
    other = reduceDocumentSession(other, {
      kind: "open_from_disk",
      id: "d2",
      displayName: "b.md",
      canonicalPath: "/root/b.md",
      displayPath: "b.md",
      text: "x",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: fp(),
    });
    collection = upsertDocument(collection, other);
    const result = evaluateExternalMoveIdentity({
      previousPath: "/root/a.md",
      candidatePath: "/root/b.md",
      authorizedCandidatePath: "/root/b.md",
      destIsDirectory: false,
      destFingerprint: fp(),
      sessionFingerprint: fp(),
      collection,
    });
    expect(result).toEqual({ safe: false, reason: "path_collision" });
  });

  it("rejects when both fileIds present and differ", () => {
    const collection = openDoc("/root/a.md", "id-a");
    const result = evaluateExternalMoveIdentity({
      previousPath: "/root/a.md",
      candidatePath: "/root/b.md",
      authorizedCandidatePath: "/root/b.md",
      destIsDirectory: false,
      destFingerprint: fp({ fileId: "id-b" }),
      sessionFingerprint: fp({ fileId: "id-a" }),
      collection,
    });
    expect(result).toEqual({ safe: false, reason: "file_id_mismatch" });
  });

  it("accepts when either fileId is missing", () => {
    const collection = openDoc("/root/a.md", "id-a");
    const result = evaluateExternalMoveIdentity({
      previousPath: "/root/a.md",
      candidatePath: "/root/b.md",
      authorizedCandidatePath: "/root/b.md",
      destIsDirectory: false,
      destFingerprint: fp(),
      sessionFingerprint: fp({ fileId: "id-a" }),
      collection,
    });
    expect(result.safe).toBe(true);
  });
});
