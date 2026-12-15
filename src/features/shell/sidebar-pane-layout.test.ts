import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SIDEBAR_HEIGHTS_STORAGE_KEY,
  allocateSidebarPaneHeights,
  readSidebarPanePreferences,
  rememberSidebarPaneHeights,
  resizeSidebarBoundary,
  sidebarBoundaryRange,
  writeSidebarPanePreferences,
  type SidebarPaneMetric,
  type SidebarPanePreferences,
} from "./sidebar-pane-layout";

const panes: SidebarPaneMetric[] = [
  { id: "roots", minimum: 60, preferred: 80, collapsed: false },
  { id: "files", minimum: 96, preferred: 120, collapsed: false },
  { id: "outline", minimum: 60, preferred: 600, collapsed: false },
  { id: "recent", minimum: 60, preferred: 100, collapsed: false },
  { id: "diagnostics", minimum: 60, preferred: 80, collapsed: false },
];

const preference = (height: number, contentHeight: number) => ({
  height,
  contentHeight,
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(SIDEBAR_HEIGHTS_STORAGE_KEY);
  localStorage.removeItem("markdown-workspace.sidebar.heights.v1");
});

describe("content-aware section allocation", () => {
  it("leaves unused space instead of stretching a nearly empty Files section", () => {
    expect(allocateSidebarPaneHeights(panes, 2000, {})).toEqual({
      roots: 80,
      files: 120,
      outline: 600,
      recent: 100,
      diagnostics: 80,
    });
  });

  it("gives large virtual file lists and long outlines fair space after short sections fit", () => {
    const large = panes.map((pane) =>
      pane.id === "files" ? { ...pane, preferred: 24_000 } : pane,
    );
    const heights = allocateSidebarPaneHeights(large, 800, {});
    expect(heights).toEqual({
      roots: 80,
      files: 288,
      outline: 252,
      recent: 100,
      diagnostics: 80,
    });
    expect(Object.values(heights).reduce((sum, value) => sum + value, 0)).toBe(800);
  });

  it("refits manual preferences on short windows without overwriting them", () => {
    const preferences = { files: preference(500, 120), outline: preference(300, 600) };
    const small = allocateSidebarPaneHeights(panes, 430, preferences);
    for (const pane of panes)
      expect(small[pane.id]).toBeGreaterThanOrEqual(pane.minimum);
    expect(Object.values(small).reduce((sum, value) => sum + value, 0)).toBeCloseTo(
      430,
    );
    expect(allocateSidebarPaneHeights(panes, 2000, preferences).files).toBe(500);
    expect(preferences).toEqual({
      files: preference(500, 120),
      outline: preference(300, 600),
    });
  });

  it("preserves minima for an outer scroll fallback below minimum usable height", () => {
    expect(allocateSidebarPaneHeights(panes, 100, {})).toEqual({
      roots: 60,
      files: 96,
      outline: 60,
      recent: 60,
      diagnostics: 60,
    });
  });

  it("uses only the header for a collapsed section despite a stored large size", () => {
    const collapsed = panes.map((pane) =>
      pane.id === "files"
        ? { ...pane, minimum: 40, preferred: 40, collapsed: true }
        : pane,
    );
    expect(
      allocateSidebarPaneHeights(collapsed, 1200, { files: preference(500, 120) })
        .files,
    ).toBe(40);
    const remembered = rememberSidebarPaneHeights(
      collapsed,
      { files: 40, outline: 400 },
      { files: preference(500, 120) },
    );
    expect(remembered.files).toEqual(preference(500, 120));
    expect(remembered.outline).toEqual(preference(400, 600));
  });

  it("grows previously empty manually sized sections when content arrives", () => {
    const manual = { outline: preference(60, 60), diagnostics: preference(60, 60) };
    const filled = panes.map((pane) =>
      pane.id === "diagnostics" ? { ...pane, preferred: 240 } : pane,
    );
    const heights = allocateSidebarPaneHeights(filled, 2000, manual);
    expect(heights.outline).toBe(600);
    expect(heights.diagnostics).toBe(240);
  });

  it("shrinks content back automatically but preserves manual sizes for unchanged content", () => {
    const manual = { outline: preference(200, 600) };
    expect(allocateSidebarPaneHeights(panes, 2000, manual).outline).toBe(200);
    const short = panes.map((pane) =>
      pane.id === "outline" ? { ...pane, preferred: 80 } : pane,
    );
    expect(allocateSidebarPaneHeights(short, 2000, manual).outline).toBe(80);
  });

  it("tolerates obsolete numeric in-memory preferences during hot reload", () => {
    const old = { outline: 24 } as unknown as SidebarPanePreferences;
    expect(allocateSidebarPaneHeights(panes, 2000, old).outline).toBe(600);
  });
});

describe("boundary redistribution", () => {
  const initial = { roots: 80, files: 120, outline: 200, recent: 100, diagnostics: 80 };

  it("grows the upper section by shrinking lower neighbours in order", () => {
    const next = resizeSidebarBoundary(panes, initial, 1, 170, 580);
    expect(next).toEqual({
      roots: 80,
      files: 290,
      outline: 60,
      recent: 70,
      diagnostics: 80,
    });
  });

  it("borrows from earlier neighbours when the section immediately above is minimal", () => {
    const next = resizeSidebarBoundary(panes, initial, 1, -40, 580);
    expect(next).toEqual({
      roots: 64,
      files: 96,
      outline: 240,
      recent: 100,
      diagnostics: 80,
    });
  });

  it("can use free space but clamps both extremes to usable minima", () => {
    const range = sidebarBoundaryRange(panes, initial, 1, 1000);
    expect(range).toEqual({ minimum: 156, maximum: 820, value: 200 });
    expect(resizeSidebarBoundary(panes, initial, 1, 9999, 1000)).toEqual({
      roots: 80,
      files: 740,
      outline: 60,
      recent: 60,
      diagnostics: 60,
    });
    expect(resizeSidebarBoundary(panes, initial, 1, -9999, 1000)).toEqual({
      roots: 60,
      files: 96,
      outline: 244,
      recent: 100,
      diagnostics: 80,
    });
  });

  it("skips collapsed neighbours and ignores boundaries without two open sides", () => {
    const collapsed = panes.map((pane) =>
      pane.id === "outline"
        ? { ...pane, minimum: 40, preferred: 40, collapsed: true }
        : pane,
    );
    const heights = { ...initial, outline: 40 };
    const next = resizeSidebarBoundary(collapsed, heights, 1, 30, 600);
    expect(next.outline).toBe(40);
    expect(next.recent).toBe(70);
    expect(resizeSidebarBoundary(panes, initial, 4, 30, 600)).toBe(initial);
  });
});

describe("optional height storage", () => {
  it.each(["null", "[]", "42", "broken"])("ignores corrupt values: %s", (raw) => {
    localStorage.setItem(SIDEBAR_HEIGHTS_STORAGE_KEY, raw);
    expect(readSidebarPanePreferences()).toEqual({});
  });

  it("accepts only known finite and bounded heights", () => {
    localStorage.setItem(
      SIDEBAR_HEIGHTS_STORAGE_KEY,
      JSON.stringify({
        roots: preference(80, 80),
        files: preference(-1, 80),
        outline: { height: "300", contentHeight: 80 },
        recent: preference(1e8, 80),
        diagnostics: preference(100, 240),
        unexpected: preference(400, 80),
      }),
    );
    expect(readSidebarPanePreferences()).toEqual({
      roots: preference(80, 80),
      diagnostics: preference(100, 240),
    });
    writeSidebarPanePreferences({
      files: preference(123, 120),
      outline: preference(Infinity, 600),
      recent: preference(99_000, 100),
    });
    expect(readSidebarPanePreferences()).toEqual({ files: preference(123, 120) });
  });

  it("ignores absolute-only v1 storage and malformed or unbounded content bases", () => {
    localStorage.setItem(
      "markdown-workspace.sidebar.heights.v1",
      JSON.stringify({ outline: 24, diagnostics: 24 }),
    );
    expect(readSidebarPanePreferences()).toEqual({});
    localStorage.setItem(
      SIDEBAR_HEIGHTS_STORAGE_KEY,
      JSON.stringify({
        files: 24,
        outline: preference(200, -1),
        diagnostics: preference(200, 1e20),
        recent: { height: 100 },
      }),
    );
    expect(readSidebarPanePreferences()).toEqual({});
  });

  it("tolerates blocked reads and writes", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(readSidebarPanePreferences()).toEqual({});
    expect(() =>
      writeSidebarPanePreferences({ files: preference(300, 120) }),
    ).not.toThrow();
  });
});
