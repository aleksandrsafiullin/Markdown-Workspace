import { describe, expect, it } from "vitest";
import { createEmptyWorkspaceSession, addWorkspaceRoot } from "./workspace-session";
import { validateWorkspaceRootAddition } from "./root-validation";

describe("workspace root validation", () => {
  const baseRoot = {
    id: "root-1",
    canonicalPath: "/workspace",
    displayName: "workspace",
    authorized: true,
  };

  it("rejects duplicate roots", () => {
    const session = addWorkspaceRoot(createEmptyWorkspaceSession(), baseRoot);
    const result = validateWorkspaceRootAddition(session, "/workspace/");
    expect(result).toEqual({ ok: false, conflict: "duplicate" });
  });

  it("rejects nested roots", () => {
    const session = addWorkspaceRoot(createEmptyWorkspaceSession(), baseRoot);
    const nested = validateWorkspaceRootAddition(session, "/workspace/docs");
    const parent = validateWorkspaceRootAddition(session, "/");
    expect(nested).toEqual({ ok: false, conflict: "nested" });
    expect(parent).toEqual({ ok: false, conflict: "nested" });
  });

  it("accepts independent roots", () => {
    const session = addWorkspaceRoot(createEmptyWorkspaceSession(), baseRoot);
    expect(validateWorkspaceRootAddition(session, "/other")).toEqual({ ok: true });
  });

  it("validates webfs virtual paths for duplicate and nested", () => {
    const session = addWorkspaceRoot(createEmptyWorkspaceSession(), {
      id: "w1",
      canonicalPath: "webfs:abc",
      displayName: "abc",
      authorized: true,
    });
    expect(validateWorkspaceRootAddition(session, "webfs:abc")).toEqual({
      ok: false,
      conflict: "duplicate",
    });
    expect(validateWorkspaceRootAddition(session, "webfs:abc/docs")).toEqual({
      ok: false,
      conflict: "nested",
    });
    expect(validateWorkspaceRootAddition(session, "webfs:other")).toEqual({
      ok: true,
    });
  });
});
