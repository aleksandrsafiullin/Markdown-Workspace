import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SIDEBAR_SECTION_EXPANDED,
  SIDEBAR_SECTIONS_STORAGE_KEY,
  readSidebarSectionExpanded,
  writeSidebarSectionExpanded,
} from "./sidebar-section-expanded";

describe("sidebar-section-expanded", () => {
  afterEach(() => {
    localStorage.removeItem(SIDEBAR_SECTIONS_STORAGE_KEY);
  });

  it("defaults to all expanded when empty", () => {
    expect(readSidebarSectionExpanded()).toEqual(DEFAULT_SIDEBAR_SECTION_EXPANDED);
  });

  it("round-trips persisted flags", () => {
    writeSidebarSectionExpanded({
      roots: false,
      files: false,
      outline: true,
      recent: false,
      diagnostics: false,
    });
    expect(readSidebarSectionExpanded()).toEqual({
      roots: false,
      files: false,
      outline: true,
      recent: false,
      diagnostics: false,
    });
  });

  it("falls back gracefully on corrupt JSON", () => {
    localStorage.setItem(SIDEBAR_SECTIONS_STORAGE_KEY, "{not-json");
    expect(readSidebarSectionExpanded()).toEqual(DEFAULT_SIDEBAR_SECTION_EXPANDED);
  });

  it("fills missing keys as expanded", () => {
    localStorage.setItem(
      SIDEBAR_SECTIONS_STORAGE_KEY,
      JSON.stringify({ files: false }),
    );
    expect(readSidebarSectionExpanded()).toEqual({
      roots: true,
      files: false,
      outline: true,
      recent: true,
      diagnostics: true,
    });
  });
});
