# Getting started

**Related:** [Install](install.md) · [Shortcuts](keyboard-shortcuts.md) · [Data safety](data-safety-and-recovery.md)

In-app: **Help → Getting started** opens an optional guide to the basics.

## First launch

1. Start **Markdown Workspace**.
   With no restored document, the welcome screen appears without an empty tab. Closing the final tab returns to this screen; **New** creates a document when you need one.
2. The application opens directly in the main interface. To view the optional guide to opening files, saving, folders and external changes, choose **Help → Getting started**.
3. Open **Settings** (⌘, / Ctrl+,) to set language (English, Русский, العربية, 中文, Français or Español) and theme (light / dark / system). Settings is a settings-only page (no document tabs or formatting toolbar).

## Open, edit, save

| Action | How |
|---|---|
| Open file | **File → Open** (⌘O / Ctrl+O) or drag a `.md` file onto the window |
| New buffer | **File → New** (⌘N / Ctrl+N) |
| Save | **File → Save** (⌘S / Ctrl+S) — atomic write with fingerprint check |
| Save As | **File → Save As** (⌘⇧S / Ctrl+Shift+S) |
| Open folder | **File → Open Folder** (⌘⇧O / Ctrl+Shift+O) — adds a workspace root in the sidebar |

Pane layout uses **View** presets (**Show Preview Only** / **Show Both Panes** / **Show Editor Only**, ⌘1–3 / Ctrl+1–3) plus source/preview visibility toggles — not a single locked “mode”.

Newly opened files show the preview alone; restored sessions retain their saved pane choices. Click rendered text to write, correct or delete it; select text and use the formatting toolbar. Undo and Redo share the document's history with the source pane. Use **Save** to write your changes to the Markdown file.

Headings, paragraphs, list text and table cells support direct editing. Code, diagrams, math, images, footnote syntax and other protected constructs keep their rendered view; use the source pane to change their syntax. Ordinary surrounding text remains editable. If a selection cannot be changed safely in the preview, the app suggests selecting text within a single editable block and preserves the file. Files over 100,000 characters retain their preview and offer **Open source** instead of direct rendered editing. A paste that crosses this limit remains in the document and can still be saved.

Optional toolbar control **Show unsaved changes** highlights intra-line adds and shows deleted text in the editor versus the last saved buffer (not Git blame / authorship). The document toolbar includes Undo and Redo.

## Workspace

- Add one or more folders as roots to browse documentation trees.
- Use the file tree, outline, and workspace search (⌘⇧F / Ctrl+Shift+F).
- Quick Open: ⌘P / Ctrl+P. Command palette: ⌘⇧P / Ctrl+Shift+P.

Explorer sections fit their content automatically: a short file list stays compact while a long outline gets more room. Drag a horizontal boundary to redistribute height; long lists scroll within their section. Manual sizes are remembered. Double-click a boundary or choose **Fit sections to content** beside the Explorer title to return to automatic sizing. Click any section title, including Diagnostics, to collapse or reopen that section.

Saved manual heights apply to the same amount of content. When a section gains or loses content, such as new headings or diagnostics, its height is calculated automatically again. Empty sections keep comfortable padding around their text.

## External editors

Markdown Workspace cooperates with Cursor, VS Code, Git, and other tools. If a file changes on disk:

- **Clean** buffer → can reload automatically
- **Dirty** buffer → your edits are kept; conflict UI asks what to keep (never silent overwrite)

Details: [Data safety and recovery](data-safety-and-recovery.md).

## Next

- [Markdown features](markdown-features.md) — GFM, math, Mermaid, alerts, SVG
- [Export](export.md) — HTML export and print / PDF
- [Settings](settings.md) · [Privacy](privacy.md) · [Updates](updates.md)

## Read and correct a document

- Toggle **#** to show or hide subdued source line numbers in Preview. Selection cues appear only when both panes are visible.
- Select a phrase in Preview and choose **Bold** or **Italic** again to remove that style. Use the same block command to return to ordinary text.
- Hide the sidebar with **⌘⌥B** on Mac or **Ctrl+Alt+B** on Windows. Drag its inner edge to resize it or focus the divider and use the arrow keys. Each section, including Diagnostics, can collapse independently.
- Diagnostics offers a correction when there is a specific safe edit. Review ambiguous text manually. A reference outside the open folders is unverified. Open the containing folder to check the link without changing the document.

Explorer marks symbolic links with a link icon. A linked file can open within an authorized workspace. Open the original folder to browse a linked directory. File actions are unavailable on link rows so you cannot accidentally rename, move or trash the target.
