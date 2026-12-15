import { describe, expect, it } from "vitest";
import {
  createEmptyWorkspaceSession,
  addWorkspaceRoot,
  removeWorkspaceRoot,
  reorderWorkspaceRoots,
  reorderWorkspaceRootsByIds,
} from "./workspace-session";

describe("workspace session", () => {
  const rootA = {
    id: "a",
    canonicalPath: "/a",
    displayName: "a",
    authorized: true,
  };
  const rootB = {
    id: "b",
    canonicalPath: "/b",
    displayName: "b",
    authorized: true,
  };

  it("adds roots and selects first active root", () => {
    let session = createEmptyWorkspaceSession();
    session = addWorkspaceRoot(session, rootA);
    expect(session.roots).toHaveLength(1);
    expect(session.activeRootId).toBe("a");
    session = addWorkspaceRoot(session, rootB);
    expect(session.activeRootId).toBe("a");
  });

  it("removes roots and updates active root", () => {
    let session = addWorkspaceRoot(
      addWorkspaceRoot(createEmptyWorkspaceSession(), rootA),
      rootB,
    );
    session = removeWorkspaceRoot(session, "a");
    expect(session.roots).toHaveLength(1);
    expect(session.activeRootId).toBe("b");
  });

  it("reorders roots by index and id list", () => {
    let session = addWorkspaceRoot(
      addWorkspaceRoot(createEmptyWorkspaceSession(), rootA),
      rootB,
    );
    session = reorderWorkspaceRoots(session, 1, 0);
    expect(session.roots.map((root) => root.id)).toEqual(["b", "a"]);
    session = reorderWorkspaceRootsByIds(session, ["a", "b"]);
    expect(session.roots.map((root) => root.id)).toEqual(["a", "b"]);
  });
});
