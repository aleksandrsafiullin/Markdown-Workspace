import { describe, expect, it } from "vitest";
import {
  filterShortcutReference,
  sortShortcutReference,
  type ShortcutReferenceEntry,
} from "./shortcut-reference";

const SAMPLE: readonly ShortcutReferenceEntry[] = [
  {
    id: "file.save",
    label: "Save",
    category: "file",
    shortcuts: ["Mod+S"],
  },
  {
    id: "edit.find",
    label: "Find…",
    category: "edit",
    shortcuts: ["Mod+F"],
  },
  {
    id: "help.about",
    label: "About",
    category: "help",
    shortcuts: [],
  },
];

describe("shortcut-reference", () => {
  it("omits commands without shortcuts", () => {
    expect(filterShortcutReference(SAMPLE, "")).toHaveLength(2);
  });

  it("filters by label, id, category, or chord", () => {
    expect(filterShortcutReference(SAMPLE, "save").map((e) => e.id)).toEqual([
      "file.save",
    ]);
    expect(filterShortcutReference(SAMPLE, "edit.").map((e) => e.id)).toEqual([
      "edit.find",
    ]);
    expect(filterShortcutReference(SAMPLE, "file").map((e) => e.id)).toEqual([
      "file.save",
    ]);
    expect(filterShortcutReference(SAMPLE, "mod+f").map((e) => e.id)).toEqual([
      "edit.find",
    ]);
  });

  it("matches formatted Ctrl/⌘ display chords", () => {
    expect(filterShortcutReference(SAMPLE, "Ctrl+S").map((e) => e.id)).toEqual([
      "file.save",
    ]);
    expect(filterShortcutReference(SAMPLE, "⌘S").map((e) => e.id)).toEqual([
      "file.save",
    ]);
    expect(filterShortcutReference(SAMPLE, "ctrl+f").map((e) => e.id)).toEqual([
      "edit.find",
    ]);
  });

  it("sorts by category then label", () => {
    const sorted = sortShortcutReference([SAMPLE[0]!, SAMPLE[1]!]);
    expect(sorted.map((e) => e.id)).toEqual(["edit.find", "file.save"]);
  });
});
