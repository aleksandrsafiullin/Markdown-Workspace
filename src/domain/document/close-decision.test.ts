import { describe, expect, it } from "vitest";
import { decideCloseAll, decideCloseDocument } from "./close-decision";
import { createUntitledDocument } from "./lifecycle";
import type { DiskFingerprint } from "./types";

const fingerprint: DiskFingerprint = {
  byteLength: 1,
  modifiedAtMs: 1,
  contentHash: "x",
};

describe("close decisions", () => {
  it("prompts for unsaved dirty documents", () => {
    const session = {
      ...createUntitledDocument("doc-1"),
      isDirty: true,
    };
    expect(decideCloseDocument(session)).toEqual({
      kind: "prompt_unsaved",
      documentId: "doc-1",
    });
  });

  it("prompts for conflicted documents", () => {
    const session = {
      ...createUntitledDocument("doc-1"),
      externalChange: {
        kind: "conflict" as const,
        baseText: "a",
        localText: "b",
        diskText: "c",
        diskFingerprint: fingerprint,
      },
    };
    expect(decideCloseDocument(session)).toEqual({
      kind: "prompt_conflict",
      documentId: "doc-1",
    });
  });

  it("allows clean documents", () => {
    expect(decideCloseDocument(createUntitledDocument("doc-1"))).toEqual({
      kind: "allow",
    });
  });

  it("close all prioritizes unsaved over conflict", () => {
    const sessions = [
      {
        ...createUntitledDocument("dirty"),
        isDirty: true,
      },
      {
        ...createUntitledDocument("conflict"),
        externalChange: {
          kind: "conflict" as const,
          baseText: "a",
          localText: "b",
          diskText: "c",
          diskFingerprint: fingerprint,
        },
      },
    ];
    expect(decideCloseAll(sessions)).toEqual({
      kind: "prompt_unsaved",
      documentId: "dirty",
    });
  });
});
