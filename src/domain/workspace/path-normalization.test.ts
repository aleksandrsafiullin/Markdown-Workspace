import { describe, expect, it } from "vitest";
import {
  isNestedWorkspacePath,
  isSameWorkspacePath,
  normalizeWorkspacePath,
} from "./path-normalization";

describe("workspace path normalization", () => {
  it("normalizes slashes and trailing separators", () => {
    expect(normalizeWorkspacePath("/tmp/docs/")).toBe("/tmp/docs");
    expect(normalizeWorkspacePath("C:\\Projects\\docs\\")).toBe("C:/Projects/docs");
  });

  it("detects duplicate and nested paths", () => {
    expect(isSameWorkspacePath("/tmp/docs", "/tmp/docs/")).toBe(true);
    expect(isNestedWorkspacePath("/tmp", "/tmp/docs")).toBe(true);
    expect(isNestedWorkspacePath("/tmp/docs", "/tmp")).toBe(true);
    expect(isNestedWorkspacePath("/tmp/docs", "/tmp/other")).toBe(false);
  });

  it("normalizes and nests webfs virtual paths", () => {
    expect(normalizeWorkspacePath("webfs:root/docs/")).toBe("webfs:root/docs");
    expect(isSameWorkspacePath("webfs:a", "webfs:a/")).toBe(true);
    expect(isNestedWorkspacePath("webfs:a", "webfs:a/docs")).toBe(true);
    expect(isNestedWorkspacePath("webfs:a", "webfs:b")).toBe(false);
  });
});
