import { describe, expect, it } from "vitest";
import { assignUniqueSlugs, slugifyHeading } from "./heading-slug";

describe("heading-slug", () => {
  it("slugifies unicode headings", () => {
    expect(slugifyHeading("Привет мир")).toBe("привет-мир");
  });

  it("deduplicates repeated headings", () => {
    const slugs = assignUniqueSlugs([{ text: "Intro" }, { text: "Intro" }]);
    expect(slugs.get(0)).toBe("intro");
    expect(slugs.get(1)).toBe("intro-2");
  });
});
