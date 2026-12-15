import { describe, expect, it } from "vitest";
import {
  MAX_NAVIGATION_HISTORY,
  canGoBack,
  canGoForward,
  createNavigationHistory,
  entryEquals,
  getNavigationTip,
  goBack,
  goForward,
  pruneEntryAtIndex,
  pushNavigation,
  type NavigationEntry,
} from "./navigation-history";

function entry(
  partial: Partial<NavigationEntry> & Pick<NavigationEntry, "source">,
): NavigationEntry {
  return {
    recordedAtMs: partial.recordedAtMs ?? 1,
    ...partial,
  };
}

describe("navigation-history", () => {
  it("truncates oldest entries at MAX_NAVIGATION_HISTORY", () => {
    let state = createNavigationHistory();
    for (let i = 0; i < MAX_NAVIGATION_HISTORY + 5; i += 1) {
      state = pushNavigation(
        state,
        entry({ path: `/doc-${i}.md`, line: 1, source: "link", recordedAtMs: i }),
      );
    }
    expect(state.entries).toHaveLength(MAX_NAVIGATION_HISTORY);
    expect(state.entries[0]?.path).toBe("/doc-5.md");
    expect(getNavigationTip(state)?.path).toBe(`/doc-${MAX_NAVIGATION_HISTORY + 4}.md`);
  });

  it("clears forward stack when pushing a new branch after back", () => {
    let state = createNavigationHistory();
    state = pushNavigation(state, entry({ path: "/a.md", line: 1, source: "tab" }));
    state = pushNavigation(state, entry({ path: "/b.md", line: 1, source: "tab" }));
    state = pushNavigation(state, entry({ path: "/c.md", line: 1, source: "tab" }));

    const back = goBack(state);
    expect(back).not.toBeNull();
    state = back!.state;
    expect(canGoForward(state)).toBe(true);

    state = pushNavigation(state, entry({ path: "/d.md", line: 1, source: "link" }));
    expect(state.entries.map((item) => item.path)).toEqual(["/a.md", "/b.md", "/d.md"]);
    expect(canGoForward(state)).toBe(false);
  });

  it("treats equal tip push as a no-op", () => {
    let state = createNavigationHistory();
    state = pushNavigation(
      state,
      entry({ path: "/a.md", line: 3, column: 2, source: "outline" }),
    );
    const before = state;
    state = pushNavigation(
      state,
      entry({
        path: "/a.md",
        line: 3,
        column: 2,
        source: "search",
        recordedAtMs: 999,
      }),
    );
    expect(state).toBe(before);
    expect(state.index).toBe(0);
  });

  it("compares documentId when both set, else path; ignores source/time", () => {
    expect(
      entryEquals(
        entry({ documentId: "d1", path: "/a.md", line: 2, source: "tab" }),
        entry({ documentId: "d1", path: "/other.md", line: 2, source: "link" }),
      ),
    ).toBe(true);

    expect(
      entryEquals(
        entry({ path: "/a.md", line: 1, source: "tab" }),
        entry({ path: "/a.md", line: 1, source: "outline" }),
      ),
    ).toBe(true);

    expect(
      entryEquals(
        entry({ path: "/a.md", line: 1, source: "tab" }),
        entry({ path: "/b.md", line: 1, source: "tab" }),
      ),
    ).toBe(false);
  });

  it("compares anchorId when either entry has one", () => {
    expect(
      entryEquals(
        entry({ path: "/a.md", line: 1, anchorId: "sec", source: "anchor" }),
        entry({ path: "/a.md", line: 99, anchorId: "sec", source: "anchor" }),
      ),
    ).toBe(true);

    expect(
      entryEquals(
        entry({ path: "/a.md", line: 1, anchorId: "sec", source: "anchor" }),
        entry({ path: "/a.md", line: 1, source: "outline" }),
      ),
    ).toBe(false);
  });

  it("reports canGoBack only when index >= 1", () => {
    let state = createNavigationHistory();
    expect(canGoBack(state)).toBe(false);
    state = pushNavigation(state, entry({ path: "/a.md", source: "tab" }));
    expect(canGoBack(state)).toBe(false);
    state = pushNavigation(state, entry({ path: "/b.md", source: "tab" }));
    expect(canGoBack(state)).toBe(true);
    expect(canGoForward(state)).toBe(false);
  });

  it("goBack / goForward move the tip", () => {
    let state = createNavigationHistory();
    state = pushNavigation(state, entry({ path: "/a.md", source: "tab" }));
    state = pushNavigation(state, entry({ path: "/b.md", source: "tab" }));

    const back = goBack(state);
    expect(back?.entry.path).toBe("/a.md");
    state = back!.state;
    expect(canGoForward(state)).toBe(true);

    const forward = goForward(state);
    expect(forward?.entry.path).toBe("/b.md");
  });

  it("prunes an entry and clamps index", () => {
    let state = createNavigationHistory();
    state = pushNavigation(state, entry({ path: "/a.md", source: "tab" }));
    state = pushNavigation(state, entry({ path: "/b.md", source: "tab" }));
    state = pushNavigation(state, entry({ path: "/c.md", source: "tab" }));

    const back = goBack(state);
    state = back!.state;
    state = pruneEntryAtIndex(state, state.index);
    expect(state.entries.map((item) => item.path)).toEqual(["/a.md", "/c.md"]);
  });
});
