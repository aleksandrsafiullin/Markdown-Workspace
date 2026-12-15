# Privacy

Markdown Workspace is **local-first and private by default**.

## Data collection

- No account required
- No cloud sync in GA scope
- No telemetry / analytics in shipped builds
- No document content sent to external servers during normal editing

## Network usage

Optional network activity only:

| Activity | When | Hosts |
|---|---|---|
| **Update checks** | Explicit About → Check for updates, or optional automatic checks (off by default) | `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com` (signed manifest / artifacts) |
| **Remote images** | Only when preview policy allows (block / ask / allow) | Destinations you chose to load |

Opening **Third-party notices** from About may open the GitHub notices page in your browser.

## Local data

Stored only on your device:

- Settings and preferences
- Session state (open tabs, window position)
- Recovery snapshots (unsaved edit backups) — isolated from settings
- Recent files list (paths only)
- Diagnostic logs under the application data directory (`logs/app.jsonl` with rotation)

## Logs and diagnostics

Diagnostic logs are **local-only**. Default logs record operational outcomes (open/save/search lifecycle, errors with correlation ids) and **do not** include document text, clipboard contents, search queries, or search hit/snippet text. Paths are stored as basename plus a short hash — not full personal paths.

From **Settings → Privacy** you can:

- **Open log folder** — reveal the local `logs/` directory
- **Clear logs** — delete allowlisted log files only (does not touch recovery, settings, or documents)
- **Export diagnostics…** — preview and save a ZIP with build/platform metadata, a redacted config summary (custom CSS length + hash only; no CSS source), and optional allowlisted logs

The diagnostics bundle is written only to a path you choose. It is never uploaded automatically. Recovery blobs, session buffers, and document contents are excluded.

## Your documents

Your Markdown files remain yours. They are plain text on your filesystem, readable by any editor.

See also: [Updates](updates.md) · [Data safety](data-safety-and-recovery.md).
