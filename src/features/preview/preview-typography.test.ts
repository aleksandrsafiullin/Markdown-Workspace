import { describe, expect, it } from "vitest";
import { PREVIEW_FONT_FAMILY_CSS, previewTypographyStyle } from "./preview-typography";

describe("previewTypographyStyle", () => {
  it("maps known families and sizes into CSS variables", () => {
    const style = previewTypographyStyle({
      fontSizePx: 20,
      fontFamily: "serif",
    });
    expect(style["--preview-font-size" as keyof typeof style]).toBe("20px");
    expect(style["--preview-font-family" as keyof typeof style]).toBe(
      PREVIEW_FONT_FAMILY_CSS.serif,
    );
  });

  it("clamps font size to previewFontSizePx range 12–28", () => {
    expect(
      previewTypographyStyle({ fontSizePx: 10, fontFamily: "system-sans" })[
        "--preview-font-size" as keyof ReturnType<typeof previewTypographyStyle>
      ],
    ).toBe("12px");
    expect(
      previewTypographyStyle({ fontSizePx: 40, fontFamily: "system-sans" })[
        "--preview-font-size" as keyof ReturnType<typeof previewTypographyStyle>
      ],
    ).toBe("28px");
  });

  it("falls back unknown font family to system-sans", () => {
    expect(
      previewTypographyStyle({
        fontSizePx: 16,
        fontFamily: "comic-sans" as "system-sans",
      })["--preview-font-family" as keyof ReturnType<typeof previewTypographyStyle>],
    ).toBe(PREVIEW_FONT_FAMILY_CSS["system-sans"]);
  });
});
