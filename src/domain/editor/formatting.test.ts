import { describe, expect, it } from "vitest";
import { applyFormatting, type FormattingAction } from "./formatting";

const EMPTY = { from: 0, to: 0 };
const WORD = { from: 0, to: 5 }; // "hello" in "hello world"
const MULTI = { from: 0, to: 17 }; // both lines of "line one\nline two"

describe("formatting", () => {
  describe("format toggles", () => {
    it.each([
      "bold",
      "italic",
      "strikethrough",
      "inlineCode",
      "inlineMath",
      "superscript",
      "subscript",
      "link",
      "image",
      "blockquote",
      "orderedList",
      "unorderedList",
      "taskList",
      "heading1",
      "heading2",
      "heading3",
      "heading4",
      "heading5",
      "heading6",
      "fencedCode",
      "displayMath",
      "mermaidFence",
      "htmlDetails",
    ] as const)(
      "round trips a selected line through %s without the editor history",
      (action) => {
        const source = "alpha\n\nhello\n\nomega";
        const selection = { from: 7, to: 12 };
        const formatted = applyFormatting(source, selection, action);
        expect(formatted.text).not.toBe(source);
        expect(applyFormatting(formatted.text, formatted.selection, action)).toEqual({
          text: source,
          selection,
        });
      },
    );

    it.each([
      ["bold", "__word__", "word"],
      ["bold", "***word***", "*word*"],
      ["italic", "***word***", "**word**"],
      ["italic", "**word**", "***word***"],
      ["bold", "_word_", "_**word**_"],
      ["bold", "**one word two**", "**one** word **two**"],
      ["bold", "**word!**", "word!"],
      ["bold", "**Hello (word) here.**", "**Hello** (word) **here.**"],
      ["italic", "*«word» здесь*", "«word» *здесь*"],
      ["italic", "*word. Текст*", "word. *Текст*"],
      ["strikethrough", "~~word。后文~~", "word。~~后文~~"],
      ["bold", "**word؟ نهاية**", "word؟ **نهاية**"],
      ["strikethrough", "~~one word~~", "~~one~~ word"],
      ["bold", "**one**word**two**", "**onewordtwo**"],
      ["bold", "**[word](url) two**", "[word](url) **two**"],
      ["bold", "__awordb__", "**a**word**b**"],
      ["bold", "**^word^**", "^word^"],
      ["bold", "~word~", "**~word~**"],
      ["italic", "^word^", "*^word^*"],
      ["bold", "\\*\\*word\\*\\*", "\\*\\***word**\\*\\*"],
      ["link", '[word](https://example.org/path "title")', "word"],
      ["link", "[word][ref]\n\n[ref]: /path", "word\n\n[ref]: /path"],
      ["orderedList", "- [x] word", "1. word"],
      ["taskList", "- [x] word", "word"],
      ["heading2", "### word", "## word"],
      ["heading2", "## word", "word"],
    ] as const)("interprets %s in %s", (action, source, expected) => {
      const from = source.indexOf("word");
      const result = applyFormatting(source, { from, to: from + 4 }, action);
      expect(result.text).toBe(expected);
      expect(result.text.slice(result.selection.from, result.selection.to)).toBe(
        "word",
      );
    });

    it("excludes trailing whitespace from a double-click selection", () => {
      const result = applyFormatting("one two", { from: 0, to: 4 }, "bold");
      expect(result).toEqual({ text: "**one** two", selection: { from: 2, to: 5 } });
    });
    it("keeps source-only mark toggles available above the preview editing cap", () => {
      const prefix = "x".repeat(110_000) + "\n\n";
      const from = prefix.length + 2;
      expect(
        applyFormatting(prefix + "**word**", { from, to: from + 4 }, "bold").text,
      ).toBe(prefix + "word");
    });
    it.each([
      ["heading1", "# "],
      ["blockquote", "> "],
      ["taskList", "- [ ] "],
      ["orderedList", "1. "],
      ["unorderedList", "- "],
    ] as const)("starts %s at an empty caret", (action, text) => {
      expect(applyFormatting("", EMPTY, action)).toEqual({
        text,
        selection: { from: text.length, to: text.length },
      });
    });
    it("does not affect the next line when the selection ends at its start", () => {
      const result = applyFormatting(
        "alpha\nbeta\nnext",
        { from: 0, to: 11 },
        "orderedList",
      );
      expect(result.text).toBe("1. alpha\n2. beta\nnext");
      expect(applyFormatting(result.text, result.selection, "orderedList").text).toBe(
        "alpha\nbeta\nnext",
      );
    });
    it("removes the style under a caret and preserves position", () => {
      expect(applyFormatting("one **word**", { from: 8, to: 8 }, "bold")).toEqual({
        text: "one word",
        selection: { from: 6, to: 6 },
      });
    });
    it("removes Markdown markers included in a source selection", () => {
      expect(applyFormatting("**word**", { from: 0, to: 8 }, "bold")).toEqual({
        text: "word",
        selection: { from: 0, to: 4 },
      });
    });
  });

  describe("bold", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("hello", { from: 5, to: 5 }, "bold");
      expect(result.text).toBe("hello**bold**");
      expect(result.selection).toEqual({ from: 7, to: 11 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("hello world", WORD, "bold");
      expect(result.text).toBe("**hello** world");
      expect(result.selection).toEqual({ from: 2, to: 7 });
    });
  });

  describe("italic", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "italic");
      expect(result.text).toBe("*italic*");
      expect(result.selection).toEqual({ from: 1, to: 7 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("hello world", WORD, "italic");
      expect(result.text).toBe("*hello* world");
      expect(result.selection).toEqual({ from: 1, to: 6 });
    });
  });

  describe("strikethrough", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "strikethrough");
      expect(result.text).toBe("~~strike~~");
      expect(result.selection).toEqual({ from: 2, to: 8 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("hello world", WORD, "strikethrough");
      expect(result.text).toBe("~~hello~~ world");
      expect(result.selection).toEqual({ from: 2, to: 7 });
    });
  });

  describe("inlineCode", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "inlineCode");
      expect(result.text).toBe("`code`");
      expect(result.selection).toEqual({ from: 1, to: 5 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("hello world", WORD, "inlineCode");
      expect(result.text).toBe("`hello` world");
      expect(result.selection).toEqual({ from: 1, to: 6 });
    });
  });

  describe("fencedCode", () => {
    it("wraps placeholder inside fence on empty caret", () => {
      const result = applyFormatting("before", { from: 6, to: 6 }, "fencedCode");
      expect(result.text).toBe("before\n\n```\ncode\n```");
      expect(result.selection).toEqual({ from: 12, to: 16 });
    });

    it("wraps selected text inside fence (does not delete)", () => {
      const result = applyFormatting("hello world", WORD, "fencedCode");
      expect(result.text).toBe("```\nhello\n```\n\n world");
      expect(result.selection).toEqual({ from: 4, to: 9 });
    });
  });

  describe("link", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "link");
      expect(result.text).toBe("[text](url)");
      expect(result.selection).toEqual({ from: 1, to: 5 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("hello world", WORD, "link");
      expect(result.text).toBe("[hello](url) world");
      expect(result.selection).toEqual({ from: 1, to: 6 });
    });
  });

  describe("image", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "image");
      expect(result.text).toBe("![alt](url)");
      expect(result.selection).toEqual({ from: 2, to: 5 });
    });

    it("wraps selected text as alt", () => {
      const result = applyFormatting("hello world", WORD, "image");
      expect(result.text).toBe("![hello](url) world");
      expect(result.selection).toEqual({ from: 2, to: 7 });
    });
  });

  describe("blockquote", () => {
    it("prefixes current line on empty caret", () => {
      const result = applyFormatting("hello", EMPTY, "blockquote");
      expect(result.text).toBe("> hello");
      expect(result.selection).toEqual({ from: 2, to: 2 });
    });

    it("prefixes selected multi-line block", () => {
      const result = applyFormatting("line one\nline two", MULTI, "blockquote");
      expect(result.text).toBe("> line one\n> line two");
    });
  });

  describe("orderedList", () => {
    it("numbers current line on empty caret", () => {
      const result = applyFormatting("hello", EMPTY, "orderedList");
      expect(result.text).toBe("1. hello");
      expect(result.selection).toEqual({ from: 3, to: 3 });
    });

    it("numbers multi-line selection", () => {
      const result = applyFormatting("alpha\nbeta", { from: 0, to: 9 }, "orderedList");
      expect(result.text).toBe("1. alpha\n2. beta");
    });
  });

  describe("unorderedList", () => {
    it("prefixes current line on empty caret", () => {
      const result = applyFormatting("hello", EMPTY, "unorderedList");
      expect(result.text).toBe("- hello");
      expect(result.selection).toEqual({ from: 2, to: 2 });
    });

    it("prefixes multi-line selection", () => {
      const result = applyFormatting(
        "alpha\nbeta",
        { from: 0, to: 9 },
        "unorderedList",
      );
      expect(result.text).toBe("- alpha\n- beta");
    });

    it("inserts indented nested bullet at end of ordered item", () => {
      const text = "1. item";
      const caret = { from: text.length, to: text.length };
      const result = applyFormatting(text, caret, "unorderedList");
      expect(result.text).toBe("1. item\n   - ");
      expect(result.selection).toEqual({
        from: result.text.length,
        to: result.text.length,
      });
    });

    it("inserts nested bullet after ordered item when caret is on that line", () => {
      const result = applyFormatting("1. item", { from: 3, to: 3 }, "unorderedList");
      expect(result.text).toBe("1. item\n   - ");
    });

    it("inserts indented nested bullet on empty line immediately under ordered item", () => {
      const text = "1. item\n";
      const result = applyFormatting(text, { from: 8, to: 8 }, "unorderedList");
      expect(result.text).toBe("1. item\n   - ");
      expect(result.selection).toEqual({
        from: result.text.length,
        to: result.text.length,
      });
    });

    it("indents nested bullet to two-digit ordered marker width", () => {
      const text = "10. item";
      const caret = { from: text.length, to: text.length };
      const result = applyFormatting(text, caret, "unorderedList");
      expect(result.text).toBe("10. item\n    - ");
    });

    it("does not nest when the ordered marker has no space (1.item)", () => {
      const result = applyFormatting("1.item", { from: 6, to: 6 }, "unorderedList");
      expect(result.text).toBe("- 1.item");
    });

    it("does not nest across a blank line that already exited the list", () => {
      const text = "1. item\n\n";
      const result = applyFormatting(text, { from: 9, to: 9 }, "unorderedList");
      expect(result.text).toBe("1. item\n\n- ");
    });

    it("keeps range toggle on an ordered line (does not nest)", () => {
      const result = applyFormatting("1. item", { from: 0, to: 7 }, "unorderedList");
      expect(result.text).toBe("- item");
    });
  });

  describe("taskList", () => {
    it("prefixes current line on empty caret", () => {
      const result = applyFormatting("hello", EMPTY, "taskList");
      expect(result.text).toBe("- [ ] hello");
      expect(result.selection).toEqual({ from: 6, to: 6 });
    });

    it("prefixes multi-line selection", () => {
      const result = applyFormatting("alpha\nbeta", { from: 0, to: 9 }, "taskList");
      expect(result.text).toBe("- [ ] alpha\n- [ ] beta");
    });

    it("inserts indented nested task item under an ordered item", () => {
      const text = "1. item";
      const caret = { from: text.length, to: text.length };
      const result = applyFormatting(text, caret, "taskList");
      expect(result.text).toBe("1. item\n   - [ ] ");
      expect(result.selection).toEqual({
        from: result.text.length,
        to: result.text.length,
      });
    });
  });

  describe.each([
    ["heading1", "# "],
    ["heading2", "## "],
    ["heading3", "### "],
    ["heading4", "#### "],
    ["heading5", "##### "],
    ["heading6", "###### "],
  ] as const satisfies ReadonlyArray<readonly [FormattingAction, string]>)(
    "%s",
    (action, prefix) => {
      it("prefixes current line on empty caret", () => {
        const result = applyFormatting("Title", EMPTY, action);
        expect(result.text).toBe(`${prefix}Title`);
        expect(result.selection).toEqual({ from: prefix.length, to: prefix.length });
      });

      it("prefixes selected line text", () => {
        const result = applyFormatting("Title more", { from: 0, to: 5 }, action);
        expect(result.text).toBe(`${prefix}Title more`);
      });
    },
  );

  describe("horizontalRule", () => {
    // Replace-insert: non-empty selection is replaced by the HR snippet.
    it("inserts rule on empty caret", () => {
      const result = applyFormatting("before", { from: 6, to: 6 }, "horizontalRule");
      expect(result.text).toBe("before\n\n---\n\n");
      expect(result.selection).toEqual({ from: 6, to: 13 });
    });

    it("replaces selected text with rule", () => {
      const result = applyFormatting("hello world", WORD, "horizontalRule");
      expect(result.text).toBe("\n\n---\n\n world");
      expect(result.selection).toEqual({ from: 0, to: 7 });
    });
  });

  describe("table", () => {
    // Replace-insert: non-empty selection is replaced by the table stub.
    const stub = "\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n";

    it("inserts stub on empty caret", () => {
      const result = applyFormatting("before", { from: 6, to: 6 }, "table");
      expect(result.text).toBe(`before${stub}`);
      expect(result.selection).toEqual({ from: 6, to: 6 + stub.length });
    });

    it("replaces selected text with stub", () => {
      const result = applyFormatting("hello world", WORD, "table");
      expect(result.text).toBe(`${stub} world`);
      expect(result.selection).toEqual({ from: 0, to: stub.length });
    });
  });

  describe("inlineMath", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "inlineMath");
      expect(result.text).toBe("$math$");
      expect(result.selection).toEqual({ from: 1, to: 5 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("hello world", WORD, "inlineMath");
      expect(result.text).toBe("$hello$ world");
      expect(result.selection).toEqual({ from: 1, to: 6 });
    });
  });

  describe("displayMath", () => {
    it("wraps placeholder inside display delimiters on empty caret", () => {
      const result = applyFormatting("before", { from: 6, to: 6 }, "displayMath");
      expect(result.text).toBe("before\n\n$$\nmath\n$$");
      expect(result.selection).toEqual({ from: 11, to: 15 });
    });

    it("wraps selected text inside display delimiters", () => {
      const result = applyFormatting("hello world", WORD, "displayMath");
      expect(result.text).toBe("$$\nhello\n$$\n\n world");
      expect(result.selection).toEqual({ from: 3, to: 8 });
    });
  });

  describe("mermaidFence", () => {
    const stub = "flowchart LR\n    A --> B";

    it("wraps flowchart stub inside mermaid fence on empty caret", () => {
      const result = applyFormatting("before", { from: 6, to: 6 }, "mermaidFence");
      expect(result.text).toBe(`before\n\n\`\`\`mermaid\n${stub}\n\`\`\``);
      expect(result.selection).toEqual({ from: 19, to: 19 + stub.length });
    });

    it("wraps selected text inside mermaid fence", () => {
      const result = applyFormatting("hello world", WORD, "mermaidFence");
      expect(result.text).toBe("```mermaid\nhello\n```\n\n world");
      expect(result.selection).toEqual({ from: 11, to: 16 });
    });
  });

  describe("footnote", () => {
    it("inserts reference and appends definition stub on empty caret", () => {
      const result = applyFormatting("Sentence.", { from: 9, to: 9 }, "footnote");
      expect(result.text).toBe("Sentence.[^note]\n\n[^note]: ");
      expect(result.selection).toEqual({ from: 11, to: 15 });
    });

    it("does not duplicate definition when stub already exists", () => {
      const text = "Hi.[^note]\n\n[^note]: existing";
      const result = applyFormatting(text, { from: 3, to: 3 }, "footnote");
      expect(result.text).toBe("Hi.[^note][^note]\n\n[^note]: existing");
      expect(result.selection).toEqual({ from: 5, to: 9 });
    });

    it("replaces selection with footnote reference", () => {
      const result = applyFormatting("hello world", WORD, "footnote");
      expect(result.text).toBe("[^note] world\n\n[^note]: ");
      expect(result.selection).toEqual({ from: 2, to: 6 });
    });
  });

  describe("htmlDetails", () => {
    const prefix = "<details>\n<summary>Summary</summary>\n\n";

    it("inserts details block with content placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "htmlDetails");
      expect(result.text).toBe(
        "<details>\n<summary>Summary</summary>\n\nDetails\n\n</details>\n",
      );
      expect(result.selection).toEqual({
        from: prefix.length,
        to: prefix.length + "Details".length,
      });
    });

    it("wraps selected text as details content", () => {
      const result = applyFormatting("hello world", WORD, "htmlDetails");
      expect(result.text).toBe(
        "<details>\n<summary>Summary</summary>\n\nhello\n\n</details>\n\n\n world",
      );
      expect(result.selection).toEqual({
        from: prefix.length,
        to: prefix.length + "hello".length,
      });
    });
  });

  describe("superscript", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("", EMPTY, "superscript");
      expect(result.text).toBe("^sup^");
      expect(result.selection).toEqual({ from: 1, to: 4 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("hello world", WORD, "superscript");
      expect(result.text).toBe("^hello^ world");
      expect(result.selection).toEqual({ from: 1, to: 6 });
    });
  });

  describe("subscript", () => {
    it("wraps placeholder on empty caret", () => {
      const result = applyFormatting("H", { from: 1, to: 1 }, "subscript");
      expect(result.text).toBe("H~sub~");
      expect(result.selection).toEqual({ from: 2, to: 5 });
    });

    it("wraps selected text", () => {
      const result = applyFormatting("H2O", { from: 1, to: 2 }, "subscript");
      expect(result.text).toBe("H~2~O");
      expect(result.selection).toEqual({ from: 2, to: 3 });
    });
  });

  describe.each([
    ["alertNote", "NOTE"],
    ["alertTip", "TIP"],
    ["alertImportant", "IMPORTANT"],
    ["alertWarning", "WARNING"],
    ["alertCaution", "CAUTION"],
  ] as const)("%s", (action, kind) => {
    it("inserts empty alert stub at caret", () => {
      const result = applyFormatting("before", { from: 6, to: 6 }, action);
      expect(result.text).toBe(`before\n\n> [!${kind}]\n> `);
      expect(result.selection).toEqual({
        from: 8 + `> [!${kind}]\n> `.length,
        to: 8 + `> [!${kind}]\n> `.length,
      });
    });

    it("wraps selected text as alert body", () => {
      const result = applyFormatting("hello world", WORD, action);
      expect(result.text).toBe(`> [!${kind}]\n> hello\n\n world`);
      expect(result.selection).toEqual({
        from: `> [!${kind}]\n> `.length,
        to: `> [!${kind}]\n> `.length + "hello".length,
      });
    });

    it("prefixes each selected line for multiline body", () => {
      const result = applyFormatting("line one\nline two", MULTI, action);
      expect(result.text).toBe(`> [!${kind}]\n> line one\n> line two`);
      expect(result.selection).toEqual({
        from: `> [!${kind}]\n> `.length,
        to: `> [!${kind}]\n> `.length + "line one".length,
      });
    });
  });
});
