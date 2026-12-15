import { describe, expect, it } from "vitest";
import { rankCommands, type CommandPaletteEntry } from "./command-palette";

const SAMPLE: readonly CommandPaletteEntry[] = [
  {
    id: "file.save",
    label: "Save",
    category: "file",
    shortcuts: ["Mod+S"],
    enabled: true,
  },
  {
    id: "edit.find",
    label: "Find",
    category: "edit",
    shortcuts: ["Mod+F"],
    enabled: false,
    disabledReason: "Coming in a later update",
  },
  {
    id: "format.bold",
    label: "Bold",
    category: "format",
    shortcuts: ["Mod+B"],
    enabled: true,
  },
  {
    id: "command.palette",
    label: "Command Palette",
    category: "app",
    shortcuts: ["Mod+Shift+P"],
    enabled: true,
  },
];

describe("rankCommands", () => {
  it("orders by category then label when query is empty", () => {
    const ranked = rankCommands("", SAMPLE);
    expect(ranked.map((item) => item.entry.id)).toEqual([
      "file.save",
      "edit.find",
      "format.bold",
      "command.palette",
    ]);
  });

  it("fuzzy-ranks by label and drops non-matches", () => {
    const ranked = rankCommands("bol", SAMPLE);
    expect(ranked.map((item) => item.entry.id)).toEqual(["format.bold"]);
    expect(ranked[0]!.score).toBeGreaterThan(0);
  });

  it("can match command id tokens", () => {
    const ranked = rankCommands("file.save", SAMPLE);
    expect(ranked.some((item) => item.entry.id === "file.save")).toBe(true);
  });
});
