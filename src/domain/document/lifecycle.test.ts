import { describe, expect, it } from "vitest";
import {
  createUntitledDocument,
  reduceDocumentSession,
  isDocumentSaveBlocked,
  isDocumentInConflict,
  isAutosaveEligible,
  getConflictComparison,
} from "./lifecycle";
import type { DiskFingerprint } from "./types";

const fingerprint: DiskFingerprint = {
  byteLength: 5,
  modifiedAtMs: 1,
  contentHash: "hash",
};

describe("document lifecycle", () => {
  it("creates an untitled document", () => {
    const session = createUntitledDocument("doc-1");
    expect(session.isDirty).toBe(false);
    expect(session.location).toBeNull();
    expect(session.editorVisible).toBe(false);
    expect(session.previewVisible).toBe(true);
  });

  it("set_view_mode maps triad to pane visibility", () => {
    const base = createUntitledDocument("doc-1");
    const read = reduceDocumentSession(base, {
      kind: "set_view_mode",
      viewMode: "read",
    });
    expect(read.editorVisible).toBe(false);
    expect(read.previewVisible).toBe(true);

    const edit = reduceDocumentSession(base, {
      kind: "set_view_mode",
      viewMode: "edit",
    });
    expect(edit.editorVisible).toBe(true);
    expect(edit.previewVisible).toBe(false);
  });

  it("set_pane_visibility clamps both-off", () => {
    const base = createUntitledDocument("doc-1");
    const clamped = reduceDocumentSession(base, {
      kind: "set_pane_visibility",
      editorVisible: false,
      previewVisible: false,
    });
    expect(clamped.editorVisible).toBe(false);
    expect(clamped.previewVisible).toBe(true);

    const previewOnly = reduceDocumentSession(base, {
      kind: "set_pane_visibility",
      editorVisible: false,
      previewVisible: true,
    });
    expect(previewOnly.editorVisible).toBe(false);
    expect(previewOnly.previewVisible).toBe(true);
  });

  it("toggle panes refuse hiding the last visible pane", () => {
    const previewOnly = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "set_pane_visibility",
      editorVisible: false,
      previewVisible: true,
    });
    const stillPreview = reduceDocumentSession(previewOnly, {
      kind: "toggle_preview_pane",
    });
    expect(stillPreview).toEqual(previewOnly);

    const both = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "set_view_mode",
      viewMode: "split",
    });
    const editorOff = reduceDocumentSession(both, {
      kind: "toggle_editor_pane",
    });
    expect(editorOff.editorVisible).toBe(false);
    expect(editorOff.previewVisible).toBe(true);
  });

  it("marks dirty on apply_change when text differs from base", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });

    const edited = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "hello world",
    });

    expect(edited.isDirty).toBe(true);
    expect(edited.recoveryRevision).toBe(1);
  });

  it("clears dirty state after mark_saved", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const edited = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "changed",
    });
    const saved = reduceDocumentSession(edited, {
      kind: "mark_saved",
      text: "changed",
      fingerprint: { ...fingerprint, contentHash: "new" },
      savedAtMs: 100,
    });

    expect(saved.isDirty).toBe(false);
    expect(saved.baseText).toBe("changed");
    expect(saved.lastExplicitSaveAtMs).toBe(100);
  });

  it("blocks save when in conflict", () => {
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
    expect(isDocumentSaveBlocked(session)).toBe(true);
    expect(isDocumentInConflict(session)).toBe(true);
  });

  it("isAutosaveEligible only when dirty+path+!RO+none", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    expect(isAutosaveEligible(opened)).toBe(false);

    const dirty = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "hello world",
    });
    expect(isAutosaveEligible(dirty)).toBe(true);

    expect(isAutosaveEligible(createUntitledDocument("u1"))).toBe(false);
    const untitledDirty = reduceDocumentSession(createUntitledDocument("u2"), {
      kind: "apply_change",
      text: "x",
    });
    expect(isAutosaveEligible(untitledDirty)).toBe(false);

    const readOnly = reduceDocumentSession(dirty, {
      kind: "set_read_only",
      isReadOnly: true,
    });
    expect(isAutosaveEligible(readOnly)).toBe(false);

    const conflicted = reduceDocumentSession(dirty, {
      kind: "apply_external_change",
      event: {
        kind: "conflict_detected",
        baseText: "hello",
        localText: "hello world",
        diskText: "disk",
        diskFingerprint: fingerprint,
      },
    });
    expect(isAutosaveEligible(conflicted)).toBe(false);

    const reloading = reduceDocumentSession(dirty, {
      kind: "apply_external_change",
      event: { kind: "external_modified", fingerprint },
    });
    expect(isAutosaveEligible(reloading)).toBe(false);

    const deleted = reduceDocumentSession(dirty, {
      kind: "mark_externally_deleted",
      lastKnownPath: "/tmp/readme.md",
    });
    expect(isAutosaveEligible(deleted)).toBe(false);

    const moved = {
      ...dirty,
      externalChange: {
        kind: "moved" as const,
        previousPath: "/tmp/readme.md",
        candidatePath: "/tmp/other.md",
      },
    };
    expect(isAutosaveEligible(moved)).toBe(false);
  });

  it("exposes conflict comparison payload from session SM", () => {
    const session = {
      ...createUntitledDocument("doc-1"),
      externalChange: {
        kind: "conflict" as const,
        baseText: "base",
        localText: "local",
        diskText: "disk",
        diskFingerprint: fingerprint,
      },
    };
    expect(getConflictComparison(session)).toEqual({
      baseText: "base",
      localText: "local",
      diskText: "disk",
      diskFingerprint: fingerprint,
    });
    expect(getConflictComparison(createUntitledDocument("doc-2"))).toBeNull();
  });

  it("accepts external reload without dirty", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const reloading = reduceDocumentSession(opened, {
      kind: "apply_external_change",
      event: { kind: "external_modified", fingerprint },
    });
    expect(reloading.externalChange.kind).toBe("reloading");

    const accepted = reduceDocumentSession(reloading, {
      kind: "accept_external_reload",
      text: "from disk",
      encoding: "utf-8",
      lineEnding: "crlf",
      hadFinalNewline: false,
      fingerprint: { ...fingerprint, contentHash: "new", byteLength: 9 },
    });
    expect(accepted.text).toBe("from disk");
    expect(accepted.baseText).toBe("from disk");
    expect(accepted.isDirty).toBe(false);
    expect(accepted.lineEnding).toBe("crlf");
    expect(accepted.externalChange.kind).toBe("none");
  });

  it("refuses accept_external_reload when dirty", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const dirty = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "local",
    });
    const refused = reduceDocumentSession(dirty, {
      kind: "accept_external_reload",
      text: "from disk",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: { ...fingerprint, contentHash: "new" },
    });
    expect(refused.text).toBe("local");
    expect(refused.isDirty).toBe(true);
  });

  it("dismisses external reload without changing text", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const reloading = reduceDocumentSession(opened, {
      kind: "apply_external_change",
      event: { kind: "external_modified", fingerprint },
    });
    const dismissed = reduceDocumentSession(reloading, {
      kind: "dismiss_external_reload",
    });
    expect(dismissed.text).toBe("hello");
    expect(dismissed.externalChange.kind).toBe("none");
  });

  it("applies conflict_detected stub without overwriting text", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "local",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const dirty = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "local-edit",
    });
    const conflicted = reduceDocumentSession(dirty, {
      kind: "apply_external_change",
      event: {
        kind: "conflict_detected",
        baseText: dirty.baseText,
        localText: dirty.text,
        diskText: "disk",
        diskFingerprint: { ...fingerprint, contentHash: "disk" },
      },
    });
    expect(conflicted.text).toBe("local-edit");
    expect(conflicted.externalChange.kind).toBe("conflict");
    if (conflicted.externalChange.kind === "conflict") {
      expect(conflicted.externalChange.diskText).toBe("disk");
    }
  });

  it("resolve_conflict_merge applies text and copies conflict diskFingerprint", () => {
    const conflictFp: DiskFingerprint = {
      byteLength: 9,
      modifiedAtMs: 99,
      contentHash: "conflict-disk",
    };
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "base",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const dirty = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "local",
    });
    const conflicted = reduceDocumentSession(dirty, {
      kind: "apply_external_change",
      event: {
        kind: "conflict_detected",
        baseText: "base",
        localText: "local",
        diskText: "disk",
        diskFingerprint: conflictFp,
      },
    });

    const merged = reduceDocumentSession(conflicted, {
      kind: "resolve_conflict_merge",
      mergedText: "merged\n",
    });

    expect(merged.text).toBe("merged\n");
    expect(merged.baseText).toBe("base");
    expect(merged.diskFingerprint).toEqual(conflictFp);
    expect(merged.isDirty).toBe(true);
    expect(merged.hadFinalNewline).toBe(true);
    expect(merged.externalChange.kind).toBe("none");
    expect(merged.recoveryRevision).toBe(dirty.recoveryRevision + 1);
  });

  it("resolve_conflict_merge is a no-op when not conflicted", () => {
    const session = createUntitledDocument("doc-1");
    const next = reduceDocumentSession(session, {
      kind: "resolve_conflict_merge",
      mergedText: "nope",
    });
    expect(next).toEqual(session);
  });

  it("resolve_conflict_keep_local sets clean and clears SM", () => {
    const conflictFp: DiskFingerprint = {
      byteLength: 9,
      modifiedAtMs: 99,
      contentHash: "conflict-disk",
    };
    const savedFp: DiskFingerprint = {
      byteLength: 5,
      modifiedAtMs: 100,
      contentHash: "saved-local",
    };
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "base",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const dirty = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "local",
    });
    const conflicted = reduceDocumentSession(dirty, {
      kind: "apply_external_change",
      event: {
        kind: "conflict_detected",
        baseText: "base",
        localText: "local",
        diskText: "disk",
        diskFingerprint: conflictFp,
      },
    });
    const recoveryBefore = conflicted.recoveryRevision;

    const kept = reduceDocumentSession(conflicted, {
      kind: "resolve_conflict_keep_local",
      text: "local",
      fingerprint: savedFp,
      hadFinalNewline: false,
      savedAtMs: 12345,
    });

    expect(kept.text).toBe("local");
    expect(kept.baseText).toBe("local");
    expect(kept.diskFingerprint).toEqual(savedFp);
    expect(kept.isDirty).toBe(false);
    expect(kept.hadFinalNewline).toBe(false);
    expect(kept.lastExplicitSaveAtMs).toBe(12345);
    expect(kept.externalChange.kind).toBe("none");
    expect(kept.recoveryRevision).toBe(recoveryBefore);
  });

  it("resolve_conflict_accept_disk loads diskText/fp and stays clean", () => {
    const conflictFp: DiskFingerprint = {
      byteLength: 4,
      modifiedAtMs: 50,
      contentHash: "disk-fp",
    };
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "readme.md",
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      text: "base",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const dirty = reduceDocumentSession(opened, {
      kind: "apply_change",
      text: "local",
    });
    const conflicted = reduceDocumentSession(dirty, {
      kind: "apply_external_change",
      event: {
        kind: "conflict_detected",
        baseText: "base",
        localText: "local",
        diskText: "disk\n",
        diskFingerprint: conflictFp,
      },
    });
    const recoveryBefore = conflicted.recoveryRevision;

    const accepted = reduceDocumentSession(conflicted, {
      kind: "resolve_conflict_accept_disk",
    });

    expect(accepted.text).toBe("disk\n");
    expect(accepted.baseText).toBe("disk\n");
    expect(accepted.diskFingerprint).toEqual(conflictFp);
    expect(accepted.isDirty).toBe(false);
    expect(accepted.hadFinalNewline).toBe(true);
    expect(accepted.externalChange.kind).toBe("none");
    expect(accepted.recoveryRevision).toBe(recoveryBefore);
  });

  it("resolve_conflict_keep_local and accept_disk are no-ops when not conflicted", () => {
    const session = createUntitledDocument("doc-1");
    expect(
      reduceDocumentSession(session, {
        kind: "resolve_conflict_keep_local",
        text: "x",
        fingerprint,
        hadFinalNewline: true,
        savedAtMs: 1,
      }),
    ).toEqual(session);
    expect(
      reduceDocumentSession(session, { kind: "resolve_conflict_accept_disk" }),
    ).toEqual(session);
  });

  it("mark_externally_deleted sets deleted + dirty without changing text", () => {
    let session = createUntitledDocument("doc-1");
    session = reduceDocumentSession(session, {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "a.md",
      canonicalPath: "/tmp/a.md",
      displayPath: "a.md",
      text: "body",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    const deleted = reduceDocumentSession(session, {
      kind: "mark_externally_deleted",
      lastKnownPath: "/tmp/a.md",
    });
    expect(deleted.externalChange).toEqual({
      kind: "deleted",
      lastKnownPath: "/tmp/a.md",
    });
    expect(deleted.isDirty).toBe(true);
    expect(deleted.text).toBe("body");
    expect(deleted.location?.canonicalPath).toBe("/tmp/a.md");
  });

  it("accept_external_move relocates path and clears externalChange", () => {
    let session = createUntitledDocument("doc-1");
    session = reduceDocumentSession(session, {
      kind: "open_from_disk",
      id: "doc-1",
      displayName: "a.md",
      canonicalPath: "/tmp/a.md",
      displayPath: "a.md",
      text: "body",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint,
    });
    session = reduceDocumentSession(session, {
      kind: "apply_change",
      text: "dirty-body",
    });
    const moved = reduceDocumentSession(session, {
      kind: "accept_external_move",
      canonicalPath: "/tmp/b.md",
      displayPath: "b.md",
      fingerprint: { ...fingerprint, contentHash: "moved" },
    });
    expect(moved.location?.canonicalPath).toBe("/tmp/b.md");
    expect(moved.displayName).toBe("b.md");
    expect(moved.text).toBe("dirty-body");
    expect(moved.isDirty).toBe(true);
    expect(moved.externalChange.kind).toBe("none");
    expect(moved.diskFingerprint?.contentHash).toBe("moved");
  });

  it("deleted → conflict_detected on reappear", () => {
    let session = createUntitledDocument("doc-1");
    session = reduceDocumentSession(session, {
      kind: "mark_externally_deleted",
      lastKnownPath: "/tmp/a.md",
    });
    const conflicted = reduceDocumentSession(session, {
      kind: "apply_external_change",
      event: {
        kind: "conflict_detected",
        baseText: "base",
        localText: "local",
        diskText: "disk",
        diskFingerprint: fingerprint,
      },
    });
    expect(conflicted.externalChange.kind).toBe("conflict");
  });

  it("restore_from_recovery sets dirty and recoveryRevision from snapshot", () => {
    const restored = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "restore_from_recovery",
      id: "doc-1",
      displayName: "note.md",
      text: "recovered",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      location: null,
      diskFingerprint: null,
      baseText: "",
      revision: 3,
    });
    expect(restored.isDirty).toBe(true);
    expect(restored.recoveryRevision).toBe(3);
    expect(restored.editorVisible).toBe(false);
    expect(restored.previewVisible).toBe(true);
    expect(restored.externalChange.kind).toBe("none");
  });

  it("restore_from_recovery with matching disk base is clean", () => {
    const restored = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "restore_from_recovery",
      id: "doc-1",
      displayName: "note.md",
      text: "same",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      location: {
        canonicalPath: "/tmp/note.md",
        displayPath: "note.md",
      },
      diskFingerprint: fingerprint,
      baseText: "same",
      revision: 5,
    });
    expect(restored.isDirty).toBe(false);
    expect(restored.recoveryRevision).toBe(0);
    expect(restored.location?.canonicalPath).toBe("/tmp/note.md");
  });

  it("open_from_memory creates a clean named buffer with null location", () => {
    const opened = reduceDocumentSession(createUntitledDocument("doc-1"), {
      kind: "open_from_memory",
      id: "doc-mem",
      displayName: "notes.md",
      text: "hello\nworld",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: false,
    });

    expect(opened.id).toBe("doc-mem");
    expect(opened.displayName).toBe("notes.md");
    expect(opened.location).toBeNull();
    expect(opened.text).toBe("hello\nworld");
    expect(opened.baseText).toBe("hello\nworld");
    expect(opened.isDirty).toBe(false);
    expect(opened.editorVisible).toBe(false);
    expect(opened.previewVisible).toBe(true);
    expect(opened.diskFingerprint).toBeNull();
    expect(opened.encoding).toBe("utf-8");
    expect(opened.lineEnding).toBe("lf");
    expect(opened.hadFinalNewline).toBe(false);
    expect(opened.isReadOnly).toBe(false);
    expect(opened.recoveryRevision).toBe(0);
  });
});
