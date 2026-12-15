# Export and print

## Export as HTML

**File → Export as HTML…** (also command palette) writes a standalone HTML file you choose.

- Preview safety rules apply (sanitized HTML, policy for links/images).
- Choose a destination path; cancellation leaves the document unchanged.

## Print / PDF

**File → Print…** (⌘⌥P / Ctrl+Alt+P) opens a chrome-free print surface in the same window.

- Use the system print dialog → **Save as PDF** (macOS) or **Microsoft Print to PDF** (Windows).
- ⌘P / Ctrl+P remains **Quick Open** (not Print). ⌘⇧P / Ctrl+Shift+P remains the command palette.

## Mermaid and images

Where the preview toolbar offers **Copy** / **Save** for Mermaid diagrams or images:

- Exports are sanitized before write.
- Native save uses a constrained IPC path (no broad filesystem access from the WebView).
