# Keyboard Shortcuts

In-app reference: **Help → Documentation** (`help.documentation`) → Shortcuts. Bindings come from the command registry; Mod is ⌘ on macOS and Ctrl on Windows/Linux.

## Collision lock (Section 30)

| Action | Chord |
|---|---|
| Quick Open | Mod+P |
| Command Palette | Mod+Shift+P |
| Print… | Mod+Alt+P |

Do **not** bind Print to Mod+P in any mode.

## Global

| Action | macOS | Windows |
|---|---|---|
| Command palette | ⌘⇧P | Ctrl+Shift+P |
| Quick open | ⌘P | Ctrl+P |
| Settings | ⌘, | Ctrl+, |
| Toggle sidebar | ⌘⌥B | Ctrl+Alt+B |

## File

| Action | macOS | Windows |
|---|---|---|
| New | ⌘N | Ctrl+N |
| Open | ⌘O | Ctrl+O |
| Open Folder | ⌘⇧O | Ctrl+Shift+O |
| Save | ⌘S | Ctrl+S |
| Save As | ⌘⇧S | Ctrl+Shift+S |
| Save All | ⌘⌥S | Ctrl+Alt+S |
| Export as HTML | — | — |
| Print… | ⌘⌥P | Ctrl+Alt+P |
| Close | ⌘W | Ctrl+W |
| Reopen Closed Tab | ⌘⇧T | Ctrl+Shift+T |

Print opens a chrome-free print surface in the same window; the system print dialog owns
the destination, so choose **Save as PDF** (macOS) / **Microsoft Print to PDF** (Windows)
there to produce a PDF. ⌘P / Ctrl+P stays Quick Open and ⌘⇧P / Ctrl+Shift+P stays the
command palette.

## Pane layout

| Action | macOS | Windows |
|---|---|---|
| Show Preview Only | ⌘1 | Ctrl+1 |
| Show Both Panes | ⌘2 | Ctrl+2 |
| Show Editor Only | ⌘3 | Ctrl+3 |

These are pane presets (command palette / View menu). You can also toggle **Editor pane** and **Preview pane** visibility independently; at least one pane must stay visible.

## Navigate

| Action | macOS | Windows |
|---|---|---|
| Back | ⌘[ | Ctrl+[ |
| Forward | ⌘] | Ctrl+] |

## Editor

| Action | macOS | Windows |
|---|---|---|
| Find | ⌘F | Ctrl+F |
| Workspace search | ⌘⇧F | Ctrl+Shift+F |
| Bold | ⌘B | Ctrl+B |
| Italic | ⌘I | Ctrl+I |
| Insert link | ⌘K | Ctrl+K |

**Find** searches the open document. In preview-only mode it opens a bar above the document, highlights rendered text and shows the current match count. Use Enter / Shift+Enter or the arrow buttons for the next / previous match; Escape closes the bar. **Match case** controls case sensitivity. Search is limited to the first 1,000 matches, with an explicit notice when more exist. Matching text inside a collapsed disclosure is revealed when you navigate to it. In source/split views, Find uses the source editor's search and replace panel, including whole-word and regular-expression options. **Workspace search** searches files in the left sidebar.

For the complete current list, use the in-app Help shortcut reference.

## Explorer section heights

Tab to a horizontal section divider. Up/Down moves it by 8 pixels; Shift+Up/Down uses 32-pixel steps. Home/End moves to the allowed limits while keeping section headers available. Enter restores automatic content sizing for all sections. Escape cancels an active pointer drag.

## Native menus note

The app, command palette and native menu labels use the selected language. System dialog buttons follow the operating system.
