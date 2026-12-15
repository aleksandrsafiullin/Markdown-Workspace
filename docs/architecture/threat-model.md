# Threat Model

**Product:** Markdown Workspace  
**Scope:** Local-first desktop app handling untrusted Markdown and filesystem access

## Assets

| Asset | Sensitivity |
|---|---|
| User Markdown files | High — integrity and confidentiality on disk |
| Recovery snapshots | High — may contain unsaved secrets |
| Settings / session | Medium |
| Application binary | Medium — supply chain |

## Trust boundaries

1. **User Markdown content** — untrusted input
2. **IPC boundary** — frontend cannot be trusted to validate paths
3. **Filesystem** — only authorized scopes accessible
4. **Network** — optional (updates, remote images per policy)
5. **External processes** — may modify open files concurrently

## Threats and mitigations

| ID | Threat | Mitigation |
|---|---|---|
| T-01 | XSS via Markdown HTML | rehype-raw + rehype-sanitize (ADR-0004); strip script/style/iframe; block on*/javascript:/data: |
| T-02 | Script injection via links | URL scheme allowlist (`http`/`https`/`mailto` only via constrained `open_external_url`); local opens via PathAuth `open_authorized_path` / `reveal_in_file_manager` — not Tauri shell/opener plugins |
| T-03 | Path traversal in image/link paths | Canonical paths; scope containment |
| T-04 | Symlink escape | Reject or resolve symlinks outside scope |
| T-05 | Data loss on save race | Fingerprint check + atomic write (ADR-0006) |
| T-06 | Silent overwrite on external edit | Conflict state machine |
| T-07 | Privilege escalation via broad capabilities | Least-privilege Tauri capabilities. The main window may destroy itself and exit only after dirty-document guards run. XSS in the WebView could request exit — accepted for a single-window desktop app — but cannot broaden filesystem, CSP, or IPC authority. Updater restart remains a separate narrow permission. |
| T-08 | Malicious update package | Official `tauri-plugin-updater` + embedded **public** key only (`plugins.updater.pubkey`); the private key stays outside source control. Signature verification is non-bypassable. Invalid signature / malformed manifest / wrong platform → installation remains untouched and the UI reports a safe error. Updater capabilities: `updater:default` + `process:allow-restart` only (no broad filesystem access). The feed uses HTTPS; optional staging can be selected only while packaging. Updater HTTP is native Rust (not WebView `fetch`), so CSP `connect-src` is not broadened for it. Downgrades remain disabled. Settings can disable automatic checks. Dirty-document guards block install/restart. Independent security review is required before a binary release. |
| T-09 | Memory exhaustion (large files) | Bounded reads; large-file mode thresholds |
| T-10 | Log leakage of personal paths / document or search content | Durable JSONL stays under the application-data log directory. Path fields use basename plus a short SHA-256 digest; free-form OS strings are scrubbed. Default logs and diagnostic archives exclude document text, search queries, and hit snippets. Diagnostic destinations are canonicalized and cannot overwrite application data. No telemetry or upload is performed. |
| T-11 | Export HTML with active content | Export uses the same Markdown sanitizer as preview, permits no remote scripts, applies `script-src 'none'`, and validates embedded data after sanitization. SVG bytes leaving the WebView use the dedicated fail-closed `sanitizeStandaloneSvg` contract, which strips `foreignObject` and `<style>` and rejects active/resource content plus external `url(...)` references in every attribute. Preview remains a separate in-WebView policy. |
| T-12 | Mermaid/KaTeX code execution | Sandboxed/strict modes; trust: false; author-forged `mermaid-block` / `dataMermaidSource` stripped before trusted transform (ADR-0004) |
| T-13 | Custom preview CSS escape | Domain `validateCustomCss` rejects `@import`, `url()`, executable constructs, and global selectors; input is size-capped and applied as text under `.preview-pane` only. Residual selectors require release security review. |
| T-14 | Image paste/drop write | Paste writes only to the document-relative configured asset directory through PathAuth. Publishing is create-only; PNG/JPEG/GIF/WebP magic bytes are checked, SVG is excluded, input is capped at 16 MiB before full decode, and rollback uses opaque allowlisted tokens. |
| T-15 | Startup, file-association, or native-drop path injection | Untrusted OS-delivered paths from arguments, single-instance forwarding, macOS open events, and native drop events are resolved and granted in Rust before the native queue emits an opaque `{grantId, kind, displayName}` item. Renderer startup payloads never contain raw paths or working directories. File grants are consumed by Rust; folder candidates require a Rust-owned confirmation dialog before persistent state changes. Non-directory candidates are rejected before durable writes. |
| T-16 | GitHub alert chrome forgery | The alert plugin uses a private prefix and per-run nonce. Public alert-like attributes are stripped before trusted promotion, and React owns localized titles. Forged alert chrome is removed rather than accepted cosmetically. |
| T-17 | Document-opened SVG → DOM (SVG track) | **Document SVG** uses the dedicated `sanitizeStandaloneSvg` policy before `innerHTML`: `foreignObject`, `<style>`, resource elements, event attributes, external/encoded URLs, and namespace/parser failures are stripped or rejected. Standalone attribute/style values containing CSS escape or comment tokens are rejected rather than passed to a second CSS parser; case/whitespace-obfuscated external `url(...)` is stripped or rejected. This prevents SVG CSS from restyling app chrome or hiding an external resource reference. **Linked Markdown SVG** remains `PreviewImage` → `read_authorized_asset` → `<img data:image/svg+xml;base64,…>` (asset mime path; not document-preview sanitize). Export/Print is disabled on SVG document tabs. Independent security review covers this boundary. |
| T-18 | Preview media copy/save output | **Clipboard image:** `copyImageToClipboard` has a PNG-only contract. MIME metadata is ignored for trust; the sink checks the exact eight-byte PNG signature, rejects short/non-PNG/oversize payloads, reads only the bounded prefix before acceptance, and caps native whole-blob reads at 16 MiB. Mermaid and linked Markdown SVG are rasterized to PNG before copy. **Save As:** every SVG disk output uses `sanitizeStandaloneSvg`; a Rust-owned save dialog issues a single-use opaque lease bound to the exact canonical destination. The renderer sends only the lease, media kind, encoded bytes, and safe display metadata. Rust revalidates standalone XML, including all-attribute external `url(...)` and CSS escape/comment rejection, plus target type, identity, and lease state. |
| T-19 | WebView remote-image loading | App CSP permits only HTTPS remote images. React `PreviewImage` remains the real policy gate: block shows a placeholder, ask requires a per-document session choice, and allow loads the image. Session allowances are in memory, clear on close/restart, do not mutate saved settings, and never carry into export or print. Other CSP directives and dangerous-scheme blocking remain unchanged. |
| T-20 | Mermaid parser abuse / renderer exhaustion | Preview, HTML export, and print share one fail-closed renderer policy. It caps source at 64 KiB, 2,048 lines, 4,096 characters per line, 1,024 statements, 1,000 nodes, 1,500 edges, and 64 nesting levels; `%%{init}`/`%%{config}` directives and common prototype-pollution keys are rejected before Mermaid. Mermaid's singleton is serialized and reset to deterministic `securityLevel: strict` configuration before and after every render. The 5-second asynchronous timeout is best-effort: `Promise.race` cannot interrupt synchronous Mermaid parsing/layout, so the pre-parse structural budgets are the enforceable CPU/OOM guard. After an asynchronous timeout, the singleton is quarantined until the underlying promise settles, preventing a late completion from overlapping another render. Rejection or timeout produces the normal render-error/fallback path; no source-controlled global configuration is applied. |

Allowing HTTPS in `img-src` lets settings-approved and per-document remote images paint in the WebView. Network image loads remain gated by `PreviewImage` and the in-memory allowlist; export and print do not read that allowlist.

## Out of scope

- Network attack surface beyond updater and optional remote images
- Physical access to machine (OS-level encryption is user's responsibility)
- Malicious OS-level hooks

## Review cadence

Independent security review is required for rendering, watchers, export, updates,
hardening, standalone SVG output, CSP, Mermaid budgets, and macOS entitlements.
Release notes must disclose any accepted residual risk.
