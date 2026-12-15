import { describe, expect, it } from "vitest";
import {
  detectLineEndings,
  normalizeToLf,
  serializeTextForWrite,
} from "./line-endings";

describe("line-endings", () => {
  it("detects lf/crlf and normalizes to lf", () => {
    expect(detectLineEndings("a\nb\n")).toEqual({
      lineEnding: "lf",
      hadFinalNewline: true,
    });
    expect(detectLineEndings("a\r\nb\r\n")).toEqual({
      lineEnding: "crlf",
      hadFinalNewline: true,
    });
    expect(normalizeToLf("a\r\nb\r")).toBe("a\nb\n");
  });

  it("serializeTextForWrite restores EOL and final newline", () => {
    expect(serializeTextForWrite("a\nb", "lf", true)).toBe("a\nb\n");
    expect(serializeTextForWrite("a\nb", "crlf", true)).toBe("a\r\nb\r\n");
    expect(serializeTextForWrite("a\nb", "lf", false)).toBe("a\nb");
    expect(serializeTextForWrite("", "lf", true)).toBe("");
  });
});
