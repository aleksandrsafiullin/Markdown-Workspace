# Markdown features

Markdown Workspace preview treats document content as **untrusted**: HTML is sanitized before the DOM; remote resources follow Settings policies.

## Supported (shipped)

| Feature | Notes |
|---|---|
| CommonMark + GFM | Tables, task lists, strikethrough, autolinks |
| Code blocks | Syntax highlighting (Shiki) |
| Math | KaTeX (`$…$` / `$$…$$`); KaTeX `trust: false` |
| Mermaid | Diagrams in fenced `mermaid` blocks; sandboxed/strict rendering |
| GitHub alerts | `> [!NOTE]` / tip / important / warning / caution |
| Superscript / subscript | Via remark-supersub |
| Footnotes | Supported where the pipeline enables them |
| Front matter | Parsed; not executed |
| SVG documents | Open `.svg` as a document kind with gated editor UX and sanitized preview |
| Images | Local images via authorized paths; remote images per Settings policy |
| Media actions | Copy/save Mermaid SVG and preview images where the toolbar exposes them |

## Security defaults

- Raw HTML is sanitized; dangerous schemes (`javascript:`, unexpected `data:`) are blocked or policy-gated.
- Export HTML uses the same safety pipeline — see [Export](export.md).

## Editor formatting

Use the formatting toolbar, command palette, and shortcuts (bold, italic, link, headings, lists, inserts). There is no separate native Format menu yet. On a narrow window, format groups fold into toolbar menus; every action stays available from those menus, the command palette, and shortcuts. Exact chords: [Keyboard shortcuts](keyboard-shortcuts.md) and in-app Help → Shortcuts.
