# Settings

Open **Settings** with ⌘, / Ctrl+, or **Markdown Workspace → Settings…** / **File** menu (platform-dependent).

## Categories (shipped)

Nav categories: **General · Appearance · Editor · Preview · Files · Privacy · Updates · Advanced**.

| Area | Examples |
|---|---|
| Appearance | Theme (light / dark / system), UI density where exposed; **Pane order** (editor↔preview in reading order when both visible) |
| Editor | Font, tab size, line numbers, word wrap, related editor prefs |
| Preview | Typography (including preview font size), **Sync editor and preview scroll**, remote image policy, custom CSS (sandboxed) |
| Files | External-change behavior, autosave, recovery timing/retention where exposed |
| Privacy | Logs folder, clear logs, export diagnostics — see [Privacy](privacy.md) |
| Updates | Automatic update checks (signed updater when configured) |
| Language | English, Russian, Arabic, Chinese, French or Spanish in General. Arabic mirrors navigation and pane order. |
| Advanced | Experimental / power-user options where exposed |

Settings persist in the application data directory (not inside your Markdown files). Invalid values are rejected; migrations run when the schema version advances.

**Preview sync depth:** sync scroll keeps editor and preview scroll positions aligned when enabled; it does not merge or rewrite document content.

## Related surfaces (not Settings categories)

- **Pane visibility** — editor / preview / sidebar toggles and View presets (⌘1 / ⌘2 / ⌘3); at least one of editor or preview must stay visible
- **Problems / diagnostics** — source and link diagnostics in the status-bar count and Problems panel (not a Settings nav item)

## Custom preview CSS

Optional custom CSS is length/hash summarized in diagnostics exports — source CSS is not uploaded. Dangerous constructs are constrained by the preview security model (ADR-0004).
