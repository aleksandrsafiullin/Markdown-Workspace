import { describe, expect, it } from "vitest";
import {
  sessionsAffectedByTrash,
  sessionsBlockingFileOperation,
} from "./file-operation-guard";
import { createUntitledDocument } from "./lifecycle";
import type { DocumentSession } from "./types";

function dirtySession(path: string): DocumentSession {
  const base = createUntitledDocument("doc-1");
  return {
    ...base,
    isDirty: true,
    location: {
      canonicalPath: path,
      displayPath: path.split("/").pop() ?? path,
    },
  };
}

describe("sessionsBlockingFileOperation", () => {
  it("blocks dirty exact file for rename", () => {
    const sessions = [dirtySession("/root/file.md")];
    const blocking = sessionsBlockingFileOperation(sessions, "/root/file.md", "exact");
    expect(blocking).toHaveLength(1);
  });

  it("blocks dirty nested file for trash tree operation", () => {
    const sessions = [dirtySession("/root/docs/note.md")];
    const blocking = sessionsBlockingFileOperation(sessions, "/root/docs", "tree");
    expect(blocking).toHaveLength(1);
  });

  it.each([
    ["C:\\notes", "C:\\notes\\nested\\a.md", true],
    ["C:\\notes\\", "C:/notes/nested/b.md", true],
    ["C:\\notes", "C:\\notes-old\\next.md", false],
    ["\\\\?\\UNC\\host\\share\\notes", "\\\\?\\UNC\\host\\share\\notes\\a.md", true],
    ["/notes", "/notes\\literal.md", false],
  ] as const)("uses the correct boundary for %s and %s", (parent, child, affected) => {
    const sessions = [dirtySession(child)];
    expect(sessionsBlockingFileOperation(sessions, parent, "tree")).toHaveLength(
      affected ? 1 : 0,
    );
    expect(sessionsAffectedByTrash(sessions, parent)).toHaveLength(affected ? 1 : 0);
  });

  it("ignores clean files", () => {
    const sessions = [
      {
        ...createUntitledDocument("doc-1"),
        location: {
          canonicalPath: "/root/file.md",
          displayPath: "file.md",
        },
      },
    ];
    const blocking = sessionsBlockingFileOperation(sessions, "/root/file.md", "exact");
    expect(blocking).toHaveLength(0);
  });
});
